package com.realestatecallai.audio

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.os.Process
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.LongBuffer

object BodhanOnnxEngine {
    private const val SR = 16000
    private const val LAYERS = 24
    private const val HEADS = 8
    private const val HEAD_DIM = 128
    private const val KV_STEP_FLOATS = LAYERS * HEADS * HEAD_DIM // 24 * 8 * 128 = 24,576
    private const val MAX_NEW_TOKENS = 384

    private val REQUIRED_FILES = listOf(
        "encoder.int8.onnx",
        "encoder.int8.onnx.data",
        "decoder.int8.onnx",
        "decoder.int8.onnx.data",
        "tokenizer.json",
    )

    private const val MODEL_TAR_URL =
        "https://huggingface.co/Mvkd2k06/indic-transcribe-flex-onnx/resolve/main/variants/int8/indic-transcribe-flex-int8.tar"

    fun downloadModel(context: Context, onProgress: (Int, String) -> Unit) {
        val dir = modelDir(context)
        dir.mkdirs()
        val conn = (URL(MODEL_TAR_URL).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 30_000
            readTimeout = 60_000
            requestMethod = "GET"
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw IllegalStateException("Download failed (HTTP $code)")
            val total = conn.contentLengthLong.coerceAtLeast(1_705_748_480L)
            var downloaded = 0L
            var lastPct = -1

            fun readFully(ins: InputStream, buf: ByteArray, len: Int): Boolean {
                var off = 0
                while (off < len) {
                    val r = ins.read(buf, off, len - off)
                    if (r < 0) return false
                    off += r
                    downloaded += r
                    val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 99)
                    if (pct != lastPct) {
                        lastPct = pct
                        onProgress(pct, "Downloading model ($pct%)…")
                    }
                }
                return true
            }

            BufferedInputStream(conn.inputStream, 65536).use { ins ->
                val header = ByteArray(512)
                val ioBuf = ByteArray(65536)
                while (readFully(ins, header, 512)) {
                    if (header.all { it == 0.toByte() }) break
                    val rawName = String(header, 0, 100, Charsets.UTF_8).trimEnd('\u0000', ' ')
                    val sizeStr = String(header, 124, 12, Charsets.US_ASCII).trim('\u0000', ' ')
                    val fileSize = if (sizeStr.isEmpty()) 0L else sizeStr.toLongOrNull(8) ?: 0L
                    val baseName = rawName.substringAfterLast('/')
                    val keep = REQUIRED_FILES.contains(baseName)
                    if (keep && fileSize > 0L) {
                        val tmp = File(dir, "$baseName.part")
                        FileOutputStream(tmp).use { fos ->
                            var rem = fileSize
                            while (rem > 0L) {
                                val want = minOf(rem, ioBuf.size.toLong()).toInt()
                                if (!readFully(ins, ioBuf, want)) throw IllegalStateException("Unexpected end of archive")
                                fos.write(ioBuf, 0, want)
                                rem -= want
                            }
                        }
                        val dest = File(dir, baseName)
                        if (dest.exists()) dest.delete()
                        if (!tmp.renameTo(dest)) throw IllegalStateException("Could not save $baseName")
                    } else if (fileSize > 0L) {
                        var rem = fileSize
                        while (rem > 0L) {
                            val want = minOf(rem, ioBuf.size.toLong()).toInt()
                            if (!readFully(ins, ioBuf, want)) break
                            rem -= want
                        }
                    }
                    val pad = ((512 - (fileSize % 512)) % 512).toInt()
                    if (pad > 0) readFully(ins, header, pad)
                }
            }
            if (!isReady(context)) throw IllegalStateException("Model archive incomplete. Try again on Wi-Fi.")
            onProgress(100, "Model ready")
        } finally {
            conn.disconnect()
        }
    }

    private fun coolDownIfWarm(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val status = pm?.currentThermalStatus ?: PowerManager.THERMAL_STATUS_NONE
            if (status >= PowerManager.THERMAL_STATUS_MODERATE) {
                try { Thread.sleep(2500) } catch (_: InterruptedException) {}
            }
        }
    }

    private data class TokenizerData(
        val pieces: Array<String>,
        val eosId: Int,
        val padId: Int,
        val itnId: Int,
        val romanizedId: Int,
        val prompts: Map<String, LongArray>,
    )

    @Volatile
    private var cachedTok: TokenizerData? = null
    private val lock = Any()

    fun modelDir(context: Context): File {
        val base = context.getExternalFilesDir(null) ?: context.filesDir
        return File(base, "models/bodhan-flex-int8")
    }

    fun isReady(context: Context): Boolean {
        val dir = modelDir(context)
        return REQUIRED_FILES.all { File(dir, it).let { f -> f.isFile && f.length() > 0L } }
    }

    fun clearOldModels(context: Context): Long {
        var freed = 0L
        fun deleteTree(f: File) {
            if (!f.exists()) return
            if (f.isDirectory) f.listFiles()?.forEach { deleteTree(it) }
            val len = if (f.isFile) f.length() else 0L
            if (f.delete()) freed += len
        }
        val targets = listOf(
            File(context.filesDir, "models"),
            File(context.filesDir, "shruti"),
            File(context.filesDir, "needle"),
            File(context.filesDir, "qwen"),
            File(context.cacheDir, "models"),
            File(context.cacheDir, "shruti"),
        )
        targets.forEach { deleteTree(it) }
        return freed
    }

    private fun loadTokenizer(dir: File): TokenizerData {
        cachedTok?.let { return it }
        val json = JSONObject(File(dir, "tokenizer.json").readText(Charsets.UTF_8))
        val piecesJson = json.getJSONArray("pieces")
        val pieces = Array(piecesJson.length()) { i -> piecesJson.getString(i) }
        val promptsObj = json.getJSONObject("prompts")
        val prompts = HashMap<String, LongArray>()
        val keys = promptsObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val arr = promptsObj.getJSONArray(k)
            prompts[k] = LongArray(arr.length()) { idx -> arr.getLong(idx) }
        }
        return TokenizerData(
            pieces = pieces,
            eosId = json.getInt("eos_id"),
            padId = json.getInt("pad_id"),
            itnId = json.getInt("itn_id"),
            romanizedId = json.getInt("romanized_id"),
            prompts = prompts,
        ).also { cachedTok = it }
    }

    private fun readWavFloat(wavPath: String): FloatArray {
        val file = File(wavPath)
        if (!file.isFile) throw IllegalArgumentException("Audio file not found: $wavPath")
        val bytes = RandomAccessFile(file, "r").use { raf ->
            val len = raf.length().toInt()
            val buf = ByteArray(len)
            raf.readFully(buf)
            buf
        }
        var dataOffset = 44
        var dataSize = (bytes.size - 44).coerceAtLeast(0)
        if (bytes.size >= 44 && bytes[0] == 'R'.code.toByte() && bytes[1] == 'I'.code.toByte()) {
            var pos = 12
            while (pos + 8 <= bytes.size) {
                val id = String(bytes, pos, 4, Charsets.US_ASCII)
                val size = ByteBuffer.wrap(bytes, pos + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
                if (id == "data") {
                    dataOffset = pos + 8
                    dataSize = size.coerceAtMost(bytes.size - dataOffset).coerceAtLeast(0)
                    break
                }
                pos += 8 + size + (size and 1)
            }
        }
        val sampleCount = dataSize / 2
        val raw = FloatArray(sampleCount)
        val bb = ByteBuffer.wrap(bytes, dataOffset, sampleCount * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until sampleCount) {
            raw[i] = bb.short.toFloat() / 32768.0f
        }
        if (raw.size >= SR) return raw
        val padded = FloatArray(SR)
        val off = (SR - raw.size) / 2
        System.arraycopy(raw, 0, padded, off, raw.size)
        return padded
    }

    private fun collapseRepeats(words: List<String>, keep: Int = 2, maxN: Int = 4): List<String> {
        var out = words
        for (n in 1..maxN) {
            val res = ArrayList<String>(out.size)
            var i = 0
            while (i < out.size) {
                if (i + n > out.size) {
                    res.add(out[i])
                    i++
                    continue
                }
                val gram = out.subList(i, i + n)
                var j = i + n
                var reps = 1
                while (j + n <= out.size && out.subList(j, j + n) == gram) {
                    reps++
                    j += n
                }
                if (reps > keep) {
                    repeat(keep) { res.addAll(gram) }
                    i = j
                } else {
                    res.add(out[i])
                    i++
                }
            }
            out = res
        }
        return out
    }

    private fun repetitionRatio(words: List<String>, n: Int = 4): Double {
        if (words.size < n) return 0.0
        val total = words.size - n + 1
        val unique = HashSet<List<String>>(total)
        for (i in 0 until total) unique.add(words.subList(i, i + n))
        return (total - unique.size).toDouble() / total.coerceAtLeast(1)
    }

    fun transcribeChunk(context: Context, wavPath: String, lang: String, mode: String): String = synchronized(lock) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
        coolDownIfWarm(context)
        val dir = modelDir(context)
        if (!isReady(context)) {
            throw IllegalStateException("On-phone speech model not installed in ${dir.absolutePath}. Open Call Config to download.")
        }
        val tok = loadTokenizer(dir)
        val audio = readWavFloat(wavPath)
        val env = OrtEnvironment.getEnvironment()
        val opts = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(2)
            setInterOpNumThreads(1)
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT)
            addConfigEntry("session.intra_op.allow_spinning", "0")
        }

        // Phase 1: Run encoder and immediately release it to keep peak RAM <= 1.4 GB
        val crossKData: FloatArray
        val crossVData: FloatArray
        val crossKShape: LongArray
        val crossVShape: LongArray

        env.createSession(File(dir, "encoder.int8.onnx").absolutePath, opts).use { enc ->
            OnnxTensor.createTensor(env, FloatBuffer.wrap(audio), longArrayOf(1L, audio.size.toLong())).use { audioTensor ->
                enc.run(mapOf("audio" to audioTensor)).use { res ->
                    val ckTensor = res.get("cross_k").get() as OnnxTensor
                    val cvTensor = res.get("cross_v").get() as OnnxTensor
                    crossKShape = ckTensor.info.shape
                    crossVShape = cvTensor.info.shape
                    val ckBuf = ckTensor.floatBuffer
                    val cvBuf = cvTensor.floatBuffer
                    crossKData = FloatArray(ckBuf.remaining()).also { ckBuf.get(it) }
                    crossVData = FloatArray(cvBuf.remaining()).also { cvBuf.get(it) }
                }
            }
        }

        // Phase 2: Run KV-cached decoder and release it immediately after
        val basePrompt = tok.prompts[lang] ?: tok.prompts["hi"] ?: throw IllegalArgumentException("Unsupported lang: $lang")
        val prompt = basePrompt.copyOf()
        when (mode) {
            "mixed" -> prompt[6] = tok.itnId.toLong()
            "romanised", "romanized" -> prompt[7] = tok.romanizedId.toLong()
        }

        val outTokens = ArrayList<Int>(128)
        var pastLen = 0
        var pastK = FloatArray(0)
        var pastV = FloatArray(0)
        var feed = prompt

        env.createSession(File(dir, "decoder.int8.onnx").absolutePath, opts).use { dec ->
            OnnxTensor.createTensor(env, FloatBuffer.wrap(crossKData), crossKShape).use { ckTensor ->
                OnnxTensor.createTensor(env, FloatBuffer.wrap(crossVData), crossVShape).use { cvTensor ->
                    for (step in 0 until MAX_NEW_TOKENS) {
                        val pkShape = longArrayOf(pastLen.toLong(), LAYERS.toLong(), HEADS.toLong(), HEAD_DIM.toLong())
                        val idsShape = longArrayOf(1L, feed.size.toLong())
                        var nextToken = tok.eosId
                        var newKArr: FloatArray
                        var newVArr: FloatArray
                        var newSteps: Int

                        OnnxTensor.createTensor(env, LongBuffer.wrap(feed), idsShape).use { idsTensor ->
                            OnnxTensor.createTensor(env, FloatBuffer.wrap(pastK), pkShape).use { pkTensor ->
                                OnnxTensor.createTensor(env, FloatBuffer.wrap(pastV), pkShape).use { pvTensor ->
                                    val inputs = mapOf(
                                        "input_ids" to idsTensor,
                                        "past_k" to pkTensor,
                                        "past_v" to pvTensor,
                                        "cross_k" to ckTensor,
                                        "cross_v" to cvTensor,
                                    )
                                    dec.run(inputs).use { res ->
                                        val logitsBuf = (res.get("logits").get() as OnnxTensor).floatBuffer
                                        val vocabSize = logitsBuf.remaining()
                                        var bestIdx = 0
                                        var bestVal = Float.NEGATIVE_INFINITY
                                        for (i in 0 until vocabSize) {
                                            val v = logitsBuf.get(i)
                                            if (v > bestVal) {
                                                bestVal = v
                                                bestIdx = i
                                            }
                                        }
                                        nextToken = bestIdx

                                        val nkTensor = res.get("new_k").get() as OnnxTensor
                                        val nvTensor = res.get("new_v").get() as OnnxTensor
                                        newSteps = nkTensor.info.shape[0].toInt()
                                        val nkBuf = nkTensor.floatBuffer
                                        val nvBuf = nvTensor.floatBuffer
                                        newKArr = FloatArray(nkBuf.remaining()).also { nkBuf.get(it) }
                                        newVArr = FloatArray(nvBuf.remaining()).also { nvBuf.get(it) }
                                    }
                                }
                            }
                        }

                        if (nextToken == tok.eosId || nextToken == tok.padId || prompt.size + outTokens.size >= 1020) {
                            break
                        }
                        outTokens.add(nextToken)

                        val nextPastLen = pastLen + newSteps
                        val mergedK = FloatArray(nextPastLen * KV_STEP_FLOATS)
                        val mergedV = FloatArray(nextPastLen * KV_STEP_FLOATS)
                        if (pastK.isNotEmpty()) {
                            System.arraycopy(pastK, 0, mergedK, 0, pastK.size)
                            System.arraycopy(pastV, 0, mergedV, 0, pastV.size)
                        }
                        System.arraycopy(newKArr, 0, mergedK, pastK.size, newKArr.size)
                        System.arraycopy(newVArr, 0, mergedV, pastV.size, newVArr.size)
                        pastK = mergedK
                        pastV = mergedV
                        pastLen = nextPastLen
                        feed = longArrayOf(nextToken.toLong())
                    }
                }
            }
        }
        opts.close()
        System.gc()

        val sb = StringBuilder(outTokens.size * 4)
        for (id in outTokens) {
            if (id in tok.pieces.indices) sb.append(tok.pieces[id])
        }
        val rawText = sb.toString().replace('\u2581', ' ').replace(Regex("\\s+"), " ").trim()
        val words = rawText.split(' ').filter { it.isNotEmpty() }
        if (words.size >= 20 && repetitionRatio(words) > 0.5) {
            return@synchronized collapseRepeats(words).joinToString(" ")
        }
        return@synchronized rawText
    }
}
