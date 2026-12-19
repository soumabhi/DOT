package com.realestatecallai.recorder

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import org.json.JSONArray
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/** Decodes any recording back to PCM16 (used for the waveform and for AI transcription). */
object PcmDecoder {

    /** Streams decoded interleaved PCM16 to [onPcm](samples, count, channels, sampleRate). */
    fun decode(file: File, onPcm: (ShortArray, Int, Int, Int) -> Unit) {
        val ex = MediaExtractor()
        ex.setDataSource(file.absolutePath)
        val track = (0 until ex.trackCount).firstOrNull {
            ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
        } ?: throw IllegalArgumentException("No audio track")
        ex.selectTrack(track)
        val fmt = ex.getTrackFormat(track)
        val mime = fmt.getString(MediaFormat.KEY_MIME)!!
        val dec = MediaCodec.createDecoderByType(mime)
        dec.configure(fmt, null, null, 0)
        dec.start()
        var channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        var rate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        var isFloat = false
        val info = MediaCodec.BufferInfo()
        var inputDone = false
        var shorts = ShortArray(0)
        try {
            while (true) {
                if (!inputDone) {
                    val i = dec.dequeueInputBuffer(10_000)
                    if (i >= 0) {
                        val buf = dec.getInputBuffer(i)!!
                        val n = ex.readSampleData(buf, 0)
                        if (n < 0) {
                            dec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            dec.queueInputBuffer(i, 0, n, ex.sampleTime, 0)
                            ex.advance()
                        }
                    }
                }
                val o = dec.dequeueOutputBuffer(info, 10_000)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val of = dec.outputFormat
                    channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    isFloat = of.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
                        of.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
                } else if (o >= 0) {
                    val out = dec.getOutputBuffer(o)!!.order(ByteOrder.nativeOrder())
                    out.position(info.offset); out.limit(info.offset + info.size)
                    val count = if (isFloat) info.size / 4 else info.size / 2
                    if (shorts.size < count) shorts = ShortArray(count)
                    if (isFloat) {
                        val fb = out.asFloatBuffer()
                        for (k in 0 until count) shorts[k] = (fb.get(k).coerceIn(-1f, 1f) * 32767).toInt().toShort()
                    } else {
                        out.asShortBuffer().get(shorts, 0, count)
                    }
                    if (count > 0) onPcm(shorts, count, channels, rate)
                    dec.releaseOutputBuffer(o, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                }
            }
        } finally {
            runCatching { dec.stop() }
            dec.release()
            ex.release()
        }
    }

    /** Peak envelope in [buckets] bars, 0..1 per bar. Cached next to the file. */
    fun waveform(file: File, buckets: Int): JSONArray {
        val cache = File(file.absolutePath + ".peaks")
        if (cache.exists()) runCatching {
            val arr = JSONArray(cache.readText())
            if (arr.length() == buckets) return arr
        }
        val peaks = mutableListOf<Int>()
        var chunkMax = 0
        var inChunk = 0
        val total = estimateFrames(file)
        val perBucket = max(1L, total / buckets).toInt()
        decode(file) { s, n, ch, _ ->
            var f = 0
            while (f < n) {
                var m = 0
                for (c in 0 until ch) if (f + c < n) m = max(m, abs(s[f + c].toInt()))
                chunkMax = max(chunkMax, m)
                inChunk++
                if (inChunk >= perBucket) { peaks.add(chunkMax); chunkMax = 0; inChunk = 0 }
                f += ch
            }
        }
        if (inChunk > 0) peaks.add(chunkMax)
        val top = max(1, peaks.maxOrNull() ?: 1).toFloat()
        val out = JSONArray()
        for (i in 0 until buckets) {
            val src = if (peaks.isEmpty()) 0 else peaks[(i.toLong() * peaks.size / buckets).toInt().coerceIn(0, peaks.size - 1)]
            out.put((src / top).toDouble())
        }
        runCatching { cache.writeText(out.toString()) }
        return out
    }

    private fun estimateFrames(file: File): Long {
        val ex = MediaExtractor()
        return try {
            ex.setDataSource(file.absolutePath)
            val f = ex.getTrackFormat(0)
            val dur = if (f.containsKey(MediaFormat.KEY_DURATION)) f.getLong(MediaFormat.KEY_DURATION) else 0L
            dur * f.getInteger(MediaFormat.KEY_SAMPLE_RATE) / 1_000_000L
        } catch (t: Throwable) {
            100_000L
        } finally {
            ex.release()
        }
    }

    /** Writes a 16 kHz mono PCM16 WAV with anti-aliased low-pass downsampling (input for speech-to-text). */
    fun toWav16kMono(src: File, dest: File) {
        val raf = RandomAccessFile(dest, "rw").apply { setLength(0); write(ByteArray(44)) }
        var dataBytes = 0L
        var pos = 0.0
        val bb = ByteBuffer.allocate(64 * 1024).order(ByteOrder.LITTLE_ENDIAN)
        decode(src) { s, n, ch, rate ->
            val step = rate / 16000.0
            val frames = n / ch
            val mono = FloatArray(frames)
            for (i in 0 until frames) {
                var sum = 0f
                val base = i * ch
                for (c in 0 until ch) sum += s[base + c]
                mono[i] = sum / ch
            }
            val radius = (step * 0.75).toInt().coerceAtLeast(1)
            bb.clear()
            while (pos < frames) {
                val center = pos.toInt()
                val sample = if (step <= 1.05) {
                    val next = (center + 1).coerceAtMost(frames - 1)
                    val frac = (pos - center).toFloat()
                    mono[center] * (1f - frac) + mono[next] * frac
                } else {
                    var acc = 0f
                    var wsum = 0f
                    val lo = (center - radius).coerceAtLeast(0)
                    val hi = (center + radius).coerceAtMost(frames - 1)
                    for (k in lo..hi) {
                        val dist = kotlin.math.abs(k - pos).toFloat()
                        val w = (1f - dist / (radius + 1f)).coerceAtLeast(0.05f)
                        acc += mono[k] * w
                        wsum += w
                    }
                    acc / wsum
                }
                bb.putShort(sample.toInt().coerceIn(-32768, 32767).toShort())
                if (bb.remaining() < 2) { raf.write(bb.array(), 0, bb.position()); dataBytes += bb.position(); bb.clear() }
                pos += step
            }
            pos -= frames
            raf.write(bb.array(), 0, bb.position()); dataBytes += bb.position()
        }
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()); h.putInt((36 + dataBytes).toInt()); h.put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()); h.putInt(16); h.putShort(1); h.putShort(1)
        h.putInt(16000); h.putInt(32000); h.putShort(2); h.putShort(16)
        h.put("data".toByteArray()); h.putInt(dataBytes.toInt())
        raf.seek(0); raf.write(h.array()); raf.close()
    }
}
