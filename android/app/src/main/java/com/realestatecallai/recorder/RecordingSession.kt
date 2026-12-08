package com.realestatecallai.recorder

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import com.realestatecallai.privileged.IPrivilegedService
import com.realestatecallai.privileged.Privileged
import com.realestatecallai.privileged.PrivilegedServer
import java.io.File
import java.io.InputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sqrt

/** One recording: privileged capture (or local mic fallback) → gain/mix → encoder. */
class RecordingSession(
    private val context: Context,
    private val config: RecorderConfig,
    val file: File,
    /** Calls use the privileged line capture; voice notes outside a call use the microphone. */
    private val usePrivileged: Boolean = true,
) {
    data class Result(
        val file: File,
        val durationMs: Long,
        val captureMode: String,
        val sourceChannels: Int,
        val outChannels: Int,
        val sampleRate: Int,
        val codec: Codec,
        val bitrate: Int,
        val oneSided: Boolean,
        val silentYou: Boolean,
        val silentCaller: Boolean,
    )

    val codec: Codec = Codec.from(config.codec).let { if (it.isSupported()) it else Codec.AAC }
    val sampleRate: Int = codec.fixedRate ?: config.sampleRate
    private val bitrate: Int = when {
        codec == Codec.WAV -> 0
        config.bitrate in codec.bitrates -> config.bitrate
        else -> codec.defaultBitrate
    }

    @Volatile var paused = false
    @Volatile private var running = false

    @Volatile var levelYou = 0f; private set
    @Volatile var levelCaller = 0f; private set
    @Volatile var captureMode = "none"; private set

    private var service: IPrivilegedService? = null
    private var input: InputStream? = null
    private var localRecord: AudioRecord? = null
    private var sourceChannels = 1
    private var outChannels = 1
    private var worker: Thread? = null
    private var framesWritten = 0L
    private var peakYou = 0
    private var peakCaller = 0
    private var startedAt = 0L

    private fun requestedMode(): Int = when (config.captureMode) {
        "mixed" -> PrivilegedServer.MODE_VOICE_CALL
        "micdown" -> PrivilegedServer.MODE_MIC_DOWNLINK
        else -> PrivilegedServer.MODE_UPLINK_DOWNLINK
    }

    /** Opens the best available source. Call off the main thread. */
    fun start(): Boolean {
        val svc = if (usePrivileged) runCatching { Privileged.connect(context) }.getOrNull() else null
        var pfd: ParcelFileDescriptor? = null
        if (svc != null) {
            pfd = runCatching { svc.startCapture(requestedMode(), sampleRate) }.getOrNull()
            if (pfd != null) {
                service = svc
                sourceChannels = svc.activeChannels().coerceIn(1, 2)
                captureMode = when (svc.activeMode()) {
                    PrivilegedServer.MODE_UPLINK_DOWNLINK -> "stereo"
                    PrivilegedServer.MODE_MIC_DOWNLINK -> "micdown"
                    else -> "mixed"
                }
                input = ParcelFileDescriptor.AutoCloseInputStream(pfd)
            }
        }
        if (pfd == null && !openLocal()) return false

        outChannels = if (codec.monoOnly || config.channels == "mono" || sourceChannels == 1) 1 else 2
        file.parentFile?.mkdirs()
        val sink = try {
            createSink(codec, file, sampleRate, outChannels, bitrate)
        } catch (t: Throwable) {
            stopSources()
            return false
        }
        running = true
        startedAt = SystemClock.elapsedRealtime()
        worker = Thread({ loop(sink) }, "recording-session").also { it.start() }
        return true
    }

    @SuppressLint("MissingPermission")
    private fun openLocal(): Boolean {
        val ladder = if (usePrivileged) listOf(
            "local-voicecall" to MediaRecorder.AudioSource.VOICE_CALL,
            "local-mic" to MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            "local-mic" to MediaRecorder.AudioSource.MIC,
        ) else listOf(
            "voice-note" to MediaRecorder.AudioSource.MIC,
            "voice-note" to MediaRecorder.AudioSource.VOICE_RECOGNITION,
        )
        for ((name, src) in ladder) {
            val min = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) continue
            val rec = runCatching {
                AudioRecord(src, sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 4)
            }.getOrNull() ?: continue
            if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); continue }
            val ok = runCatching { rec.startRecording(); rec.recordingState == AudioRecord.RECORDSTATE_RECORDING }.getOrDefault(false)
            if (!ok) { rec.release(); continue }
            localRecord = rec
            sourceChannels = 1
            captureMode = name
            return true
        }
        return false
    }

    private fun gain(db: Int): Float = 10f.pow(db / 20f)

    private fun limit(x: Float): Short {
        // Soft knee above 0.8 full-scale, hard ceiling at 1.0.
        val fs = 32767f
        val a = abs(x)
        val y = if (a <= 0.8f * fs) a else 0.8f * fs + (a - 0.8f * fs) / (1f + (a - 0.8f * fs) / (0.2f * fs))
        return (if (x < 0) -minOf(y, fs) else minOf(y, fs)).toInt().toShort()
    }

    private fun loop(sink: AudioSink) {
        val block = sampleRate / 50 // 20 ms
        val inBytes = ByteArray(block * sourceChannels * 2)
        val inShorts = ShortArray(block * sourceChannels)
        val out = ShortArray(block * 2)
        val gYou = gain(config.gainYouDb)
        val gCaller = gain(config.gainCallerDb)
        var carry = 0
        try {
            while (running) {
                val frames: Int
                val local = localRecord
                if (local != null) {
                    val n = local.read(inShorts, 0, block)
                    if (n < 0) break
                    frames = n
                } else {
                    val stream = input ?: break
                    val want = inBytes.size - carry
                    val n = stream.read(inBytes, carry, want)
                    if (n < 0) break
                    val total = carry + n
                    val usable = total - (total % (2 * sourceChannels))
                    for (i in 0 until usable / 2) {
                        inShorts[i] = ((inBytes[2 * i + 1].toInt() shl 8) or (inBytes[2 * i].toInt() and 0xff)).toShort()
                    }
                    carry = total - usable
                    if (carry > 0) System.arraycopy(inBytes, usable, inBytes, 0, carry)
                    frames = usable / (2 * sourceChannels)
                }
                if (frames <= 0 || paused) {
                    levelYou = 0f; levelCaller = 0f
                    continue
                }

                var sumYou = 0.0
                var sumCaller = 0.0
                for (f in 0 until frames) {
                    if (sourceChannels == 2) {
                        val you = inShorts[2 * f] * gYou
                        val caller = inShorts[2 * f + 1] * gCaller
                        sumYou += you * you; sumCaller += caller * caller
                        peakYou = max(peakYou, abs(inShorts[2 * f].toInt()))
                        peakCaller = max(peakCaller, abs(inShorts[2 * f + 1].toInt()))
                        if (outChannels == 2) {
                            out[2 * f] = limit(you); out[2 * f + 1] = limit(caller)
                        } else {
                            out[f] = limit(you + caller)
                        }
                    } else {
                        val g = (gYou + gCaller) / 2f
                        val v = inShorts[f] * g
                        sumYou += v * v; sumCaller += v * v
                        val p = abs(inShorts[f].toInt())
                        peakYou = max(peakYou, p); peakCaller = max(peakCaller, p)
                        out[f] = limit(v)
                    }
                }
                levelYou = (sqrt(sumYou / frames) / 32767.0).toFloat().coerceIn(0f, 1f)
                levelCaller = (sqrt(sumCaller / frames) / 32767.0).toFloat().coerceIn(0f, 1f)
                sink.write(out, frames)
                framesWritten += frames
            }
        } catch (t: Throwable) {
            // stream closed or encoder failure; finalize what we have
        } finally {
            running = false
            runCatching { sink.close() }
        }
    }

    fun elapsedMs(): Long = if (startedAt == 0L) 0 else SystemClock.elapsedRealtime() - startedAt

    private fun stopSources() {
        runCatching { service?.stopCapture() }
        runCatching { input?.close() }
        localRecord?.let { runCatching { it.stop() }; it.release() }
        localRecord = null
    }

    fun stop(): Result {
        running = false
        stopSources()
        worker?.join(5000)
        worker = null
        val oneSided = captureMode.startsWith("local-mic") ||
            (sourceChannels == 2 && ((peakYou < 8) != (peakCaller < 8)))
        return Result(
            file = file,
            durationMs = framesWritten * 1000L / sampleRate,
            captureMode = captureMode,
            sourceChannels = sourceChannels,
            outChannels = outChannels,
            sampleRate = sampleRate,
            codec = codec,
            bitrate = bitrate,
            oneSided = oneSided,
            silentYou = sourceChannels == 2 && peakYou < 8,
            silentCaller = sourceChannels == 2 && peakCaller < 8,
        )
    }
}
