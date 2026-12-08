package com.realestatecallai.recorder

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Output codecs. [fixedRate] forces the capture sample rate; [monoOnly] forces a mono mixdown. */
enum class Codec(
    val key: String,
    val label: String,
    val ext: String,
    val mime: String?,
    val fixedRate: Int? = null,
    val monoOnly: Boolean = false,
    val aacProfile: Int? = null,
    val bitrates: List<Int>,
    val defaultBitrate: Int,
) {
    AAC("aac", "AAC-LC", "m4a", MediaFormat.MIMETYPE_AUDIO_AAC,
        aacProfile = MediaCodecInfo.CodecProfileLevel.AACObjectLC,
        bitrates = listOf(64_000, 96_000, 128_000, 192_000, 256_000), defaultBitrate = 128_000),
    HE_AAC("he_aac", "HE-AAC", "m4a", MediaFormat.MIMETYPE_AUDIO_AAC,
        aacProfile = MediaCodecInfo.CodecProfileLevel.AACObjectHE,
        bitrates = listOf(32_000, 48_000, 64_000), defaultBitrate = 48_000),
    OPUS("opus", "Opus", "ogg", MediaFormat.MIMETYPE_AUDIO_OPUS, fixedRate = 48_000,
        bitrates = listOf(24_000, 32_000, 48_000, 64_000, 96_000, 128_000), defaultBitrate = 64_000),
    AMR_WB("amr_wb", "AMR-WB", "amr", MediaFormat.MIMETYPE_AUDIO_AMR_WB, fixedRate = 16_000, monoOnly = true,
        bitrates = listOf(6_600, 8_850, 12_650, 14_250, 15_850, 18_250, 19_850, 23_050, 23_850), defaultBitrate = 23_850),
    AMR_NB("amr_nb", "AMR-NB", "amr", MediaFormat.MIMETYPE_AUDIO_AMR_NB, fixedRate = 8_000, monoOnly = true,
        bitrates = listOf(4_750, 5_150, 5_900, 6_700, 7_400, 7_950, 10_200, 12_200), defaultBitrate = 12_200),
    WAV("wav", "WAV (lossless)", "wav", null, bitrates = emptyList(), defaultBitrate = 0);

    fun isSupported(): Boolean {
        if (mime == null) return true
        if (this == OPUS && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
        return list.codecInfos.any { info ->
            info.isEncoder && info.supportedTypes.any { it.equals(mime, true) } &&
                (aacProfile == null || runCatching {
                    info.getCapabilitiesForType(mime).profileLevels.any { it.profile == aacProfile }
                }.getOrDefault(false))
        }
    }

    companion object {
        fun from(key: String): Codec = entries.firstOrNull { it.key == key } ?: AAC
    }
}

/** Receives interleaved PCM16 frames and writes an encoded file. */
interface AudioSink {
    fun write(pcm: ShortArray, frames: Int)
    fun close()
}

fun createSink(codec: Codec, file: File, sampleRate: Int, channels: Int, bitrate: Int): AudioSink =
    if (codec == Codec.WAV) WavSink(file, sampleRate, channels)
    else CodecSink(codec, file, sampleRate, channels, bitrate)

class WavSink(private val file: File, private val rate: Int, private val ch: Int) : AudioSink {
    private val raf = RandomAccessFile(file, "rw").apply { setLength(0); write(ByteArray(44)) }
    private var bytes = 0L
    private var buf = ByteBuffer.allocate(0).order(ByteOrder.LITTLE_ENDIAN)

    override fun write(pcm: ShortArray, frames: Int) {
        val n = frames * ch
        if (buf.capacity() < n * 2) buf = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN)
        buf.clear()
        for (i in 0 until n) buf.putShort(pcm[i])
        raf.write(buf.array(), 0, n * 2)
        bytes += n * 2
    }

    override fun close() {
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()); h.putInt((36 + bytes).toInt()); h.put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()); h.putInt(16); h.putShort(1); h.putShort(ch.toShort())
        h.putInt(rate); h.putInt(rate * ch * 2); h.putShort((ch * 2).toShort()); h.putShort(16)
        h.put("data".toByteArray()); h.putInt(bytes.toInt())
        raf.seek(0); raf.write(h.array()); raf.close()
    }
}

/**
 * MediaCodec encoder. AAC/Opus go through MediaMuxer (m4a / ogg).
 * AMR is written as a raw .amr stream ("#!AMR\n" / "#!AMR-WB\n" + frames), like Android's AMRWriter.
 */
class CodecSink(
    private val codec: Codec,
    file: File,
    private val rate: Int,
    private val ch: Int,
    bitrate: Int,
) : AudioSink {
    private val enc: MediaCodec = MediaCodec.createEncoderByType(codec.mime!!)
    private val info = MediaCodec.BufferInfo()
    private val isAmr = codec == Codec.AMR_WB || codec == Codec.AMR_NB
    private val muxer: MediaMuxer? = if (isAmr) null else MediaMuxer(
        file.absolutePath,
        if (codec == Codec.OPUS) MediaMuxer.OutputFormat.MUXER_OUTPUT_OGG else MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4
    )
    private val raw: FileOutputStream? = if (isAmr) FileOutputStream(file).also {
        it.write((if (codec == Codec.AMR_WB) "#!AMR-WB\n" else "#!AMR\n").toByteArray())
    } else null
    private var track = -1
    private var framesIn = 0L
    private var pending = ShortArray(0)
    private var pendingFrames = 0

    init {
        val fmt = MediaFormat.createAudioFormat(codec.mime!!, rate, ch).apply {
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, rate * ch * 2) // up to 1 s per buffer
            codec.aacProfile?.let { setInteger(MediaFormat.KEY_AAC_PROFILE, it) }
        }
        enc.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        enc.start()
    }

    override fun write(pcm: ShortArray, frames: Int) {
        // Append to pending, then feed whole input buffers.
        val need = (pendingFrames + frames) * ch
        if (pending.size < need) pending = pending.copyOf(need)
        System.arraycopy(pcm, 0, pending, pendingFrames * ch, frames * ch)
        pendingFrames += frames
        feed(false)
        drain(false)
    }

    private fun feed(eos: Boolean) {
        while (pendingFrames > 0 || eos) {
            val idx = enc.dequeueInputBuffer(10_000)
            if (idx < 0) { drain(false); continue }
            val inBuf = enc.getInputBuffer(idx)!!.order(ByteOrder.LITTLE_ENDIAN)
            inBuf.clear()
            val maxFrames = inBuf.capacity() / (2 * ch)
            val n = minOf(maxFrames, pendingFrames)
            for (i in 0 until n * ch) inBuf.putShort(pending[i])
            val pts = framesIn * 1_000_000L / rate
            framesIn += n
            if (n > 0 && n < pendingFrames) {
                System.arraycopy(pending, n * ch, pending, 0, (pendingFrames - n) * ch)
            }
            pendingFrames -= n
            val last = eos && pendingFrames == 0
            enc.queueInputBuffer(idx, 0, n * ch * 2, pts, if (last) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
            if (last) return
        }
    }

    private fun drain(untilEos: Boolean) {
        while (true) {
            val idx = enc.dequeueOutputBuffer(info, if (untilEos) 10_000 else 0)
            when {
                idx == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!untilEos) return
                idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    muxer?.let { track = it.addTrack(enc.outputFormat); it.start() }
                }
                idx >= 0 -> {
                    val out = enc.getOutputBuffer(idx)!!
                    val isConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
                    if (info.size > 0 && !isConfig) {
                        out.position(info.offset); out.limit(info.offset + info.size)
                        if (muxer != null && track >= 0) muxer.writeSampleData(track, out, info)
                        raw?.let { stream ->
                            val bytes = ByteArray(info.size); out.get(bytes); stream.write(bytes)
                        }
                    }
                    val done = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                    enc.releaseOutputBuffer(idx, false)
                    if (done) return
                }
            }
        }
    }

    override fun close() {
        try {
            feed(true)
            drain(true)
        } finally {
            runCatching { enc.stop() }
            enc.release()
            runCatching { if (track >= 0) muxer?.stop() }
            muxer?.release()
            raw?.close()
        }
    }
}
