package com.realestatecallai.audio

import android.annotation.SuppressLint
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.media.AudioAttributes
import android.os.Build
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Device-level helpers used by the JS layer:
 *  - consent announcement via Android TextToSpeech (en-IN / hi-IN / or-IN)
 *  - WAV playback for the call detail screen
 *  - device identity + tamper signals for licence binding
 */
class DeviceModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "DeviceModule"

    // ---------------------------------------------------------------- TTS

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val pendingInit = mutableListOf<() -> Unit>()
    private val utterances = ConcurrentHashMap<String, Promise>()
    private val sampleJobs = ConcurrentHashMap<String, () -> Unit>()
    private val utteranceLang = ConcurrentHashMap<String, String>()

    private fun withTts(block: () -> Unit, onFail: (String) -> Unit) {
        if (ttsReady) { block(); return }
        synchronized(pendingInit) { pendingInit.add(block) }
        if (tts != null) return
        tts = TextToSpeech(ctx) { status ->
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        utteranceId?.let { id ->
                            val job = sampleJobs.remove(id)
                            if (job != null) {
                                utterances.remove(id)
                                job()
                            } else {
                                val lang = utteranceLang.remove(id)
                                utterances.remove(id)?.resolve(lang)
                            }
                        }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        utteranceId?.let { id ->
                            utteranceLang.remove(id)
                            utterances.remove(id)?.reject("TTS_ERROR", "Speech failed")
                        }
                    }
                })
                val queued = synchronized(pendingInit) { pendingInit.toList().also { pendingInit.clear() } }
                queued.forEach { it() }
            } else {
                tts = null
                synchronized(pendingInit) { pendingInit.clear() }
                onFail("Text-to-speech engine unavailable")
            }
        }
    }

    /** Languages the installed TTS engine can speak, from the ones the app offers. */
    @ReactMethod
    fun getTtsLanguages(promise: Promise) {
        withTts({
            val out = Arguments.createArray()
            for (tag in listOf("en-IN", "hi-IN", "or-IN")) {
                val r = tts?.isLanguageAvailable(Locale.forLanguageTag(tag)) ?: TextToSpeech.LANG_NOT_SUPPORTED
                if (r >= TextToSpeech.LANG_AVAILABLE) out.pushString(tag)
            }
            promise.resolve(out)
        }, { promise.reject("TTS_UNAVAILABLE", it) })
    }

    /** Speaks [text] in [languageTag] (falls back to en-IN). Resolves with the language used once speech ends. */
    @ReactMethod
    fun speak(text: String, languageTag: String, promise: Promise) {
        withTts({
            val engine = tts!!
            var used = languageTag
            var r = engine.setLanguage(Locale.forLanguageTag(languageTag))
            if (r < TextToSpeech.LANG_AVAILABLE) {
                used = "en-IN"
                r = engine.setLanguage(Locale.forLanguageTag(used))
                if (r < TextToSpeech.LANG_AVAILABLE) {
                    used = "en"
                    engine.setLanguage(Locale.ENGLISH)
                }
            }
            val id = UUID.randomUUID().toString()
            utterances[id] = promise
            utteranceLang[id] = used
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
        }, { promise.reject("TTS_UNAVAILABLE", it) })
    }

    /** Copies a bundled public test clip (FLEURS, CC-BY 4.0) as a 16 kHz WAV and resolves its path. */
    @ReactMethod
    fun bundledSample(name: String, promise: Promise) {
        Thread {
            try {
                val id = if (name == "or-IN") com.realestatecallai.R.raw.sample_or else com.realestatecallai.R.raw.sample_hi
                val src = File(ctx.cacheDir, "selftest_src.wav")
                ctx.resources.openRawResource(id).use { i -> src.outputStream().use { i.copyTo(it) } }
                val out = File(ctx.cacheDir, "selftest_16k.wav")
                com.realestatecallai.recorder.PcmDecoder.toWav16kMono(src, out)
                promise.resolve(out.absolutePath)
            } catch (t: Throwable) {
                promise.reject("SAMPLE", t.message ?: "Could not prepare sample", t)
            }
        }.start()
    }

    /** Makes a 16 kHz speech file from [text] without playing it (AI self-test). */
    @ReactMethod
    fun synthesizeSample(text: String, languageTag: String, promise: Promise) {
        withTts({
            val engine = tts!!
            if (engine.setLanguage(Locale.forLanguageTag(languageTag)) < TextToSpeech.LANG_AVAILABLE) {
                promise.reject("NO_VOICE", "This phone has no $languageTag voice")
            } else {
                val id = UUID.randomUUID().toString()
                val raw = File(ctx.cacheDir, "selftest_raw.wav")
                val out = File(ctx.cacheDir, "selftest_16k.wav")
                sampleJobs[id] = {
                    Thread {
                        try {
                            com.realestatecallai.recorder.PcmDecoder.toWav16kMono(raw, out)
                            promise.resolve(out.absolutePath)
                        } catch (t: Throwable) {
                            promise.reject("SAMPLE", t.message ?: "Could not prepare sample", t)
                        }
                    }.start()
                }
                utterances[id] = promise
                engine.synthesizeToFile(text, null, raw, id)
            }
        }, { promise.reject("TTS_UNAVAILABLE", it) })
    }

    @ReactMethod
    fun stopSpeaking(promise: Promise) {
        tts?.stop()
        utterances.values.forEach { it.resolve(null) }
        utterances.clear()
        utteranceLang.clear()
        promise.resolve(true)
    }

    // ---------------------------------------------------------- Playback

    private var player: MediaPlayer? = null

    @ReactMethod
    fun playAudio(path: String, promise: Promise) {
        try {
            player?.release()
            player = MediaPlayer().apply {
                setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build())
                setDataSource(path)
                setOnCompletionListener { it.release(); if (player === it) player = null }
                prepare()
                start()
            }
            promise.resolve(player?.duration ?: 0)
        } catch (e: Exception) {
            promise.reject("PLAYBACK_ERROR", e.message ?: "Cannot play file", e)
        }
    }

    @ReactMethod
    fun stopAudio(promise: Promise) {
        player?.let { try { it.stop() } catch (_: Exception) {}; it.release() }
        player = null
        promise.resolve(true)
    }

    @ReactMethod
    fun getAudioDurationMs(path: String, promise: Promise) {
        try {
            val f = File(path)
            // 16 kHz mono PCM16 WAV written by RecorderEngine: 32000 bytes per second after the 44-byte header.
            promise.resolve(((f.length() - 44).coerceAtLeast(0) * 1000.0 / 32000.0))
        } catch (e: Exception) {
            promise.resolve(0)
        }
    }

    /**
     * Splits a 16 kHz mono PCM16 WAV (as written by RecorderEngine) into chunk files of
     * [chunkSeconds] each, so speech models with a short input limit can process long calls.
     * Resolves the chunk paths in order.
     */
    @ReactMethod
    fun splitWav(path: String, chunkSeconds: Double, promise: Promise) {
        Thread {
            try {
                val src = File(path)
                val bytesPerSec = 32000
                val chunkBytes = (chunkSeconds * bytesPerSec).toLong().let { it - (it % 2) }
                val dataLen = (src.length() - 44).coerceAtLeast(0)
                val outDir = File(ctx.cacheDir, "chunks/${src.nameWithoutExtension}").apply {
                    deleteRecursively(); mkdirs()
                }
                val out = Arguments.createArray()
                java.io.RandomAccessFile(src, "r").use { raf ->
                    var offset = 0L
                    var index = 0
                    val buf = ByteArray(64 * 1024)
                    while (offset < dataLen) {
                        val len = minOf(chunkBytes, dataLen - offset)
                        if (len < bytesPerSec / 2) break // skip a trailing fragment under 0.5 s
                        val f = File(outDir, "chunk_%03d.wav".format(index))
                        java.io.FileOutputStream(f).use { fos ->
                            fos.write(wavHeader(len))
                            raf.seek(44 + offset)
                            var remaining = len
                            while (remaining > 0) {
                                val n = raf.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                                if (n <= 0) break
                                fos.write(buf, 0, n)
                                remaining -= n
                            }
                        }
                        out.pushString(f.absolutePath)
                        offset += len
                        index++
                    }
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.reject("SPLIT_ERROR", e.message ?: "Cannot split audio", e)
            }
        }.start()
    }

    private fun wavHeader(dataLen: Long): ByteArray {
        val h = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()); h.putInt((36 + dataLen).toInt()); h.put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()); h.putInt(16); h.putShort(1); h.putShort(1)
        h.putInt(16000); h.putInt(32000); h.putShort(2); h.putShort(16)
        h.put("data".toByteArray()); h.putInt(dataLen.toInt())
        return h.array()
    }

    // ------------------------------------------------- Identity & tamper

    @SuppressLint("HardwareIds")
    @ReactMethod
    fun getDeviceInfo(promise: Promise) {
        val m = Arguments.createMap()
        val androidId = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
        m.putString("androidId", androidId)
        m.putString("manufacturer", Build.MANUFACTURER)
        m.putString("model", Build.MODEL)
        m.putString("device", Build.DEVICE)
        m.putInt("sdk", Build.VERSION.SDK_INT)
        m.putString("packageName", ctx.packageName)
        m.putString("signatureSha256", signatureSha256())
        m.putString("installer", installerPackage())
        m.putBoolean("debuggable", (ctx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0)
        m.putBoolean("emulator", looksLikeEmulator())
        m.putBoolean("rooted", looksRooted())
        m.putString("fingerprint", sha256("$androidId|${Build.MANUFACTURER}|${Build.MODEL}|${Build.DEVICE}|${ctx.packageName}"))
        promise.resolve(m)
    }

    private fun signatureSha256(): String {
        return try {
            val pm = ctx.packageManager
            val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                info.signingInfo?.apkContentsSigners ?: emptyArray()
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES).signatures ?: emptyArray()
            }
            sigs.firstOrNull()?.let { sha256Bytes(it.toByteArray()) } ?: ""
        } catch (e: Exception) {
            ""
        }
    }

    private fun installerPackage(): String = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ctx.packageManager.getInstallSourceInfo(ctx.packageName).installingPackageName ?: ""
        } else {
            @Suppress("DEPRECATION")
            ctx.packageManager.getInstallerPackageName(ctx.packageName) ?: ""
        }
    } catch (e: Exception) { "" }

    private fun looksLikeEmulator(): Boolean =
        Build.FINGERPRINT.startsWith("generic") || Build.FINGERPRINT.contains("emulator") ||
            Build.MODEL.contains("Emulator") || Build.MODEL.contains("Android SDK built for") ||
            Build.HARDWARE.contains("goldfish") || Build.HARDWARE.contains("ranchu") ||
            Build.PRODUCT.contains("sdk_gphone")

    private fun looksRooted(): Boolean {
        val paths = listOf(
            "/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su",
            "/system/app/Superuser.apk", "/data/adb/magisk", "/system/bin/magisk"
        )
        return paths.any { File(it).exists() } || (Build.TAGS?.contains("test-keys") == true)
    }

    private fun sha256(s: String) = sha256Bytes(s.toByteArray())

    private fun sha256Bytes(b: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    override fun invalidate() {
        tts?.shutdown()
        tts = null
        player?.release()
        player = null
        super.invalidate()
    }
}
