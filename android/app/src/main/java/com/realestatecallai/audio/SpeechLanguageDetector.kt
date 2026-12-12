package com.realestatecallai.audio

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.exp

/** Classifies short windows without changing the recording passed to the speech recognizer. */
internal class SpeechLanguageDetector(private val context: Context) {
    fun detect(wav: File): WritableArray {
        val result = Arguments.createArray()
        val windows = speechWindows(wav)
        if (windows.isEmpty()) return result
        val labels = context.assets.open("dot-lid/labels.txt").bufferedReader().use { it.readLines() }
            .filter { it.isNotBlank() }
        val environment = OrtEnvironment.getEnvironment()
        OrtSession.SessionOptions().use { options ->
            options.setIntraOpNumThreads(2)
            options.setInterOpNumThreads(1)
            environment.createSession(weights().absolutePath, options).use { session ->
                for (samples in windows) {
                    OnnxTensor.createTensor(environment, arrayOf(samples)).use { audio ->
                        OnnxTensor.createTensor(environment, longArrayOf(samples.size.toLong())).use { length ->
                            session.run(mapOf("audio" to audio, "audio_length" to length)).use { output ->
                                val logits = (output[0].value as Array<*>).single() as FloatArray
                                check(logits.size == labels.size && logits.all { it.isFinite() })
                                val maximum = logits.max()
                                val scores = logits.map { exp((it - maximum).toDouble()) }
                                val total = scores.sum()
                                val map = Arguments.createMap()
                                labels.forEachIndexed { index, label -> map.putDouble(label, scores[index] / total) }
                                result.pushMap(map)
                            }
                        }
                    }
                }
            }
        }
        return result
    }

    private fun weights(): File {
        val directory = File(context.noBackupFilesDir, "language-detector").apply { mkdirs() }
        val model = File(directory, MODEL)
        if (model.length() == MODEL_SIZE) return model
        val temp = File(directory, "$MODEL.part")
        try {
            context.assets.open("dot-lid/$MODEL").use { input ->
                temp.outputStream().use { output -> input.copyTo(output) }
            }
            check(temp.length() == MODEL_SIZE && temp.renameTo(model)) { "Could not prepare the language model." }
            return model
        } finally {
            temp.delete()
        }
    }

    private fun speechWindows(wav: File): List<FloatArray> = RandomAccessFile(wav, "r").use { file ->
        check(file.readInt() == 0x52494646)
        file.readInt()
        check(file.readInt() == 0x57415645)
        var supportedFormat = false
        while (file.filePointer + 8 <= file.length()) {
            val tag = file.readInt()
            val size = Integer.toUnsignedLong(Integer.reverseBytes(file.readInt()))
            val start = file.filePointer
            check(size <= file.length() - start) { "Incomplete WAV file." }
            if (tag == 0x666d7420 && size >= 16) {
                val format = ByteBuffer.wrap(ByteArray(16).also { file.readFully(it) }).order(ByteOrder.LITTLE_ENDIAN)
                supportedFormat = format.short.toInt() == 1 && format.short.toInt() == 1 &&
                    format.int == SAMPLE_RATE && format.getShort(14).toInt() == 16
            }
            if (tag == 0x64617461 && supportedFormat) {
                val frames = size / 2
                if (frames < SAMPLE_RATE) return@use emptyList()
                val window = minOf(frames, 8L * SAMPLE_RATE)
                val starts = if (frames <= 12L * SAMPLE_RATE) listOf(0L)
                    else listOf(0L, (frames - window) / 2, frames - window)
                return@use starts.mapNotNull { offset ->
                    file.seek(start + offset * 2)
                    val buffer = ByteBuffer.wrap(ByteArray(window.toInt() * 2).also { file.readFully(it) })
                        .order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                    val pcm = FloatArray(window.toInt()) { buffer.get() / 32768f }
                    val meanSquare = pcm.sumOf { (it * it).toDouble() } / pcm.size
                    pcm.takeIf { meanSquare >= 0.00000016 }
                }
            }
            file.seek(start + size + (size % 2))
        }
        error("Language detection expects 16 kHz mono PCM WAV.")
    }

    companion object {
        private const val SAMPLE_RATE = 16_000
        private const val MODEL = "anuvani_lid.int8.onnx"
        private const val MODEL_SIZE = 168_995_871L
    }
}
