package com.realestatecallai.privileged

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Binder
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Process
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.system.exitProcess

/**
 * Runs in the shell-uid process. Opens call audio sources that normal apps
 * cannot (VOICE_CALL / VOICE_UPLINK / VOICE_DOWNLINK need CAPTURE_AUDIO_OUTPUT,
 * which the shell package holds) and streams raw PCM to the app through a pipe.
 * It never touches files or the network; encoding happens in the app.
 */
class PrivilegedServer() : IPrivilegedService.Stub() {

    /** Shizuku v13+ passes a Context when this constructor exists. */
    @Suppress("UNUSED_PARAMETER")
    constructor(context: Context) : this()

    companion object {
        const val MODE_VOICE_CALL = 0
        const val MODE_UPLINK_DOWNLINK = 1
        const val MODE_MIC_DOWNLINK = 2
        private const val BLOCK_MS = 20
        /** Uplink peak at or above this counts as "your voice line is alive". */
        private const val UPLINK_ALIVE_PEAK = 64
        /** Keep using the uplink this long after it last had sound, then fill in from the mic. */
        private const val UPLINK_HOLD_MS = 2000
    }

    @Volatile private var running = false
    @Volatile private var lastErr = ""
    @Volatile private var mode = -1
    @Volatile private var channels = 0
    private var worker: Thread? = null
    private var records: List<AudioRecord> = emptyList()

    init {
        runCatching { ShellEnv.apply() }.onFailure { lastErr = "env: ${it.message}" }
    }

    private inline fun <T> asShell(block: () -> T): T {
        val token = Binder.clearCallingIdentity()
        try {
            return block()
        } finally {
            Binder.restoreCallingIdentity(token)
        }
    }

    @SuppressLint("MissingPermission")
    private fun open(source: Int, sampleRate: Int): AudioRecord? {
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) {
            lastErr = "sample rate $sampleRate not supported"
            return null
        }
        return try {
            val builder = AudioRecord.Builder()
                .setAudioSource(source)
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                        .build()
                )
                .setBufferSizeInBytes(minBuf * 8)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setContext(ShellContext.get())
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                (source == MediaRecorder.AudioSource.MIC || source == MediaRecorder.AudioSource.VOICE_COMMUNICATION)
            ) {
                builder.setPrivacySensitive(false)
            }
            val rec = builder.build()
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                rec.release()
                lastErr = "source $source not initialised"
                null
            } else rec
        } catch (t: Throwable) {
            lastErr = "source $source: ${t.javaClass.simpleName}: ${t.message}"
            null
        }
    }

    private fun startAll(recs: List<AudioRecord>): Boolean {
        for (r in recs) {
            try {
                r.startRecording()
            } catch (t: Throwable) {
                lastErr = "startRecording: ${t.message}"
                recs.forEach { runCatching { it.stop() }; it.release() }
                return false
            }
            if (r.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                lastErr = "a source did not start recording"
                recs.forEach { runCatching { it.stop() }; it.release() }
                return false
            }
        }
        return true
    }

    private fun sourcesFor(m: Int): List<Int> = when (m) {
        MODE_UPLINK_DOWNLINK -> listOf(MediaRecorder.AudioSource.VOICE_UPLINK, MediaRecorder.AudioSource.VOICE_DOWNLINK)
        MODE_MIC_DOWNLINK -> listOf(MediaRecorder.AudioSource.VOICE_COMMUNICATION, MediaRecorder.AudioSource.VOICE_DOWNLINK)
        else -> listOf(MediaRecorder.AudioSource.VOICE_CALL)
    }

    private fun ladderFrom(requested: Int): List<Int> = when (requested) {
        MODE_UPLINK_DOWNLINK -> listOf(MODE_UPLINK_DOWNLINK, MODE_MIC_DOWNLINK, MODE_VOICE_CALL)
        MODE_MIC_DOWNLINK -> listOf(MODE_MIC_DOWNLINK, MODE_UPLINK_DOWNLINK, MODE_VOICE_CALL)
        else -> listOf(MODE_VOICE_CALL, MODE_UPLINK_DOWNLINK)
    }

    override fun startCapture(requestedMode: Int, sampleRate: Int): ParcelFileDescriptor? = asShell {
        stopCaptureInternal()
        var chosen: List<AudioRecord>? = null
        var chosenMode = -1
        for (m in ladderFrom(requestedMode)) {
            val opened = sourcesFor(m).map { open(it, sampleRate) }
            if (opened.any { it == null }) {
                opened.filterNotNull().forEach { it.release() }
                continue
            }
            val recs = opened.filterNotNull()
            if (startAll(recs)) {
                chosen = recs
                chosenMode = m
                break
            }
        }
        val recs = chosen ?: return@asShell null
        val pipe = try {
            ParcelFileDescriptor.createPipe()
        } catch (e: IOException) {
            lastErr = "pipe: ${e.message}"
            recs.forEach { runCatching { it.stop() }; it.release() }
            return@asShell null
        }
        // Some phones (e.g. MediaTek) give the caller on VOICE_DOWNLINK but an empty VOICE_UPLINK.
        // Keep the microphone open as a spare so your own voice is never lost.
        val spare = if (chosenMode == MODE_UPLINK_DOWNLINK) openSpareMic(sampleRate) else null
        records = recs
        mode = chosenMode
        channels = recs.size
        running = true
        log("capture start: mode=$chosenMode rate=$sampleRate spareMic=${spare != null}")
        worker = Thread({ pump(recs, spare, sampleRate, pipe[1]) }, "privileged-capture").also { it.start() }
        pipe[0]
    }

    private fun log(msg: String) = runCatching { System.err.println("[callrec] $msg"); System.err.flush() }

    private fun openSpareMic(sampleRate: Int): AudioRecord? {
        for (src in listOf(MediaRecorder.AudioSource.MIC, MediaRecorder.AudioSource.VOICE_COMMUNICATION)) {
            val r = open(src, sampleRate) ?: continue
            val ok = runCatching { r.startRecording(); r.recordingState == AudioRecord.RECORDSTATE_RECORDING }.getOrDefault(false)
            if (ok) return r
            runCatching { r.stop() }
            r.release()
        }
        log("spare mic could not open: $lastErr")
        return null
    }

    /** Reads 20 ms blocks from each source and writes interleaved frames. */
    private fun pump(recs: List<AudioRecord>, spareIn: AudioRecord?, sampleRate: Int, writeEnd: ParcelFileDescriptor) {
        val samples = sampleRate * BLOCK_MS / 1000
        val bufs = recs.map { ShortArray(samples) }
        val out = ByteBuffer.allocate(samples * recs.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        var spare = spareIn
        val spareBuf = ShortArray(samples)
        val holdBlocks = UPLINK_HOLD_MS / BLOCK_MS
        var blocksSinceUplink = holdBlocks + 1 // start on the mic until the uplink proves it has sound
        var usingSpare = false
        try {
            ParcelFileDescriptor.AutoCloseOutputStream(writeEnd).use { stream ->
                while (running) {
                    var n = samples
                    for (i in recs.indices) {
                        val r = recs[i].read(bufs[i], 0, samples, AudioRecord.READ_BLOCKING)
                        if (r < 0) { running = false; break }
                        if (r < n) n = r
                    }
                    if (!running || n <= 0) continue
                    val sp = spare
                    if (sp != null) {
                        val r = sp.read(spareBuf, 0, n, AudioRecord.READ_BLOCKING)
                        if (r < 0) {
                            log("spare mic stopped: $r")
                            runCatching { sp.stop() }; sp.release(); spare = null
                        } else if (r < n) java.util.Arrays.fill(spareBuf, r, n, 0)
                    }
                    if (spare != null) {
                        var peak = 0
                        for (s in 0 until n) { val a = abs(bufs[0][s].toInt()); if (a > peak) peak = a }
                        blocksSinceUplink = if (peak >= UPLINK_ALIVE_PEAK) 0 else minOf(blocksSinceUplink + 1, 1_000_000)
                        val useMic = blocksSinceUplink > holdBlocks
                        if (useMic != usingSpare) {
                            usingSpare = useMic
                            log(if (useMic) "uplink silent -> using mic for your voice" else "uplink has sound -> using uplink")
                        }
                        if (useMic) System.arraycopy(spareBuf, 0, bufs[0], 0, n)
                    }
                    out.clear()
                    for (s in 0 until n) for (c in recs.indices) out.putShort(bufs[c][s])
                    stream.write(out.array(), 0, n * recs.size * 2)
                }
            }
        } catch (e: IOException) {
            // App closed the pipe.
        } finally {
            running = false
            recs.forEach { runCatching { it.stop() }; it.release() }
            spare?.let { runCatching { it.stop() }; it.release() }
            log("capture end")
        }
    }

    private fun stopCaptureInternal() {
        running = false
        worker?.join(2000)
        worker = null
        records = emptyList()
    }

    override fun stopCapture() = asShell { stopCaptureInternal() }

    override fun activeMode(): Int = mode

    override fun activeChannels(): Int = channels

    override fun lastError(): String = lastErr

    override fun silencedChannels(): BooleanArray = asShell {
        val recs = records
        BooleanArray(recs.size) { i ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching { recs[i].activeRecordingConfiguration?.isClientSilenced == true }.getOrDefault(false)
            } else false
        }
    }

    override fun probe(audioSource: Int, sampleRate: Int): Int = asShell {
        if (running) return@asShell -2
        val rec = open(audioSource, sampleRate) ?: return@asShell -1
        try {
            rec.startRecording()
            val buf = ShortArray(sampleRate / 10)
            var nonZero = 0
            val deadline = System.currentTimeMillis() + 1000
            while (System.currentTimeMillis() < deadline) {
                val n = rec.read(buf, 0, buf.size)
                if (n <= 0) break
                for (i in 0 until n) if (buf[i].toInt() != 0) nonZero++
            }
            nonZero
        } catch (t: Throwable) {
            lastErr = t.message ?: "probe failed"
            -1
        } finally {
            runCatching { rec.stop() }
            rec.release()
        }
    }

    override fun uid(): Int = Process.myUid()

    override fun exec(command: String): String = asShell {
        try {
            val p = ProcessBuilder("sh", "-c", command).redirectErrorStream(true).start()
            val text = p.inputStream.bufferedReader().use { r ->
                val sb = StringBuilder()
                val buf = CharArray(4096)
                while (sb.length < 65536) {
                    val n = r.read(buf)
                    if (n < 0) break
                    sb.append(buf, 0, n)
                }
                sb.toString()
            }
            p.waitFor()
            text
        } catch (t: Throwable) {
            "error: ${t.message}"
        }
    }

    override fun destroy() {
        stopCaptureInternal()
        exitProcess(0)
    }
}
