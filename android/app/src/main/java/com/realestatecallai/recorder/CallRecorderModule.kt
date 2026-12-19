package com.realestatecallai.recorder

import android.Manifest
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.media.PlaybackParams
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.realestatecallai.MainActivity
import com.realestatecallai.privileged.Privileged
import com.realestatecallai.privileged.AutoSetupService
import com.realestatecallai.privileged.HelperManager
import com.realestatecallai.privileged.HelperService
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/** JS bridge for the call recorder. All payloads are JSON strings to keep the API small and stable. */
class CallRecorderModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx), LifecycleEventListener {

    override fun getName() = "CallRecorder"

    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var questionCapture: RecordingSession? = null

    private fun discardQuestion() {
        val capture = questionCapture ?: return
        questionCapture = null
        try { capture.stop() } finally { capture.file.delete() }
    }

    @ReactMethod fun startVoiceQuestion(promise: Promise) = bg(promise) {
        check(granted(Manifest.permission.RECORD_AUDIO)) { "Allow microphone access to speak to DOT." }
        check(CallRecordingService.current == null) { "Finish the current recording before speaking to DOT." }
        discardQuestion()
        val file = File.createTempFile("dot-question-", ".wav", ctx.cacheDir)
        val config = RecorderConfig(codec = "wav", channels = "mono", sampleRate = 16_000, gainCallerDb = 0)
        val capture = RecordingSession(ctx, config, file, usePrivileged = false)
        if (!capture.start()) {
            file.delete()
            error("DOT could not open the microphone.")
        }
        questionCapture = capture
        true
    }

    @ReactMethod fun finishVoiceQuestion(promise: Promise) = bg(promise) {
        val capture = questionCapture ?: error("The microphone is no longer recording.")
        questionCapture = null
        try {
            val result = capture.stop()
            check(CallRecordingService.current == null) { "A recording started. Your question was discarded." }
            check(result.durationMs >= 300) { "Speak for a little longer, then tap Send." }
            result.file.absolutePath
        } catch (t: Throwable) {
            capture.file.delete()
            throw t
        }
    }

    @ReactMethod fun cancelVoiceQuestion(promise: Promise) = bg(promise) {
        discardQuestion()
        true
    }

    @ReactMethod fun voiceQuestionLevel(promise: Promise) = bg(promise) {
        if (CallRecordingService.current != null) discardQuestion()
        questionCapture?.levelYou?.toDouble()
    }
    private val repoListener: () -> Unit = { emit("recordingsChanged", "{}") }
    private val promptListener: () -> Unit = { emit("promptChanged", "{}") }
    private var unlockRequest: Promise? = null
    private val unlockRequestCode = 7364

    @ReactMethod
    @Suppress("DEPRECATION")
    fun confirmDeviceUnlock(promise: Promise) {
        main.post {
            if (unlockRequest != null) {
                promise.reject("UNLOCK_BUSY", "An unlock prompt is already open.")
                return@post
            }
            val activity = ctx.currentActivity
            val keyguard = ctx.getSystemService(KeyguardManager::class.java)
            val intent = keyguard?.createConfirmDeviceCredentialIntent("Unlock DOT", null)
            if (activity == null || intent == null) {
                promise.reject("UNLOCK_UNAVAILABLE", "Set a screen lock in Android Settings to unlock DOT.")
                return@post
            }
            try {
                unlockRequest = promise
                activity.startActivityForResult(intent, unlockRequestCode)
            } catch (error: Exception) {
                unlockRequest = null
                promise.reject("UNLOCK_FAILED", error)
            }
        }
    }

    private val notificationListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != unlockRequestCode) return
            val pending = unlockRequest
            unlockRequest = null
            pending?.resolve(resultCode == Activity.RESULT_OK)
        }

        override fun onNewIntent(intent: Intent) {
            if (intent.hasExtra(MainActivity.EXTRA_OPEN_RECORDING)) emit("recordingNotificationOpened", "{}")
        }
    }

    init {
        ctx.addLifecycleEventListener(this)
        ctx.addActivityEventListener(notificationListener)
        RecordingRepository.addListener(repoListener)
        PendingPrompts.addListener(promptListener)
    }

    private fun emit(event: String, json: String) {
        if (!ctx.hasActiveReactInstance()) return
        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, json)
    }

    private fun bg(promise: Promise, block: () -> Any?) {
        io.execute {
            try {
                promise.resolve(block())
            } catch (t: Throwable) {
                promise.reject("ERR", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    @ReactMethod fun addListener(eventName: String) {}
    @ReactMethod fun removeListeners(count: Double) {}

    // ------------------------------------------------------------- config

    @ReactMethod fun getConfig(promise: Promise) = bg(promise) { RecorderConfig.load(ctx).toJson().toString() }

    @ReactMethod fun setConfig(json: String, promise: Promise) = bg(promise) {
        RecorderConfig.update(ctx, JSONObject(json)).toJson().toString()
    }

    @ReactMethod fun codecs(promise: Promise) = bg(promise) {
        val arr = JSONArray()
        Codec.entries.forEach { c ->
            arr.put(JSONObject().apply {
                put("key", c.key); put("label", c.label); put("ext", c.ext)
                put("supported", c.isSupported()); put("monoOnly", c.monoOnly)
                put("fixedRate", c.fixedRate ?: JSONObject.NULL)
                put("bitrates", JSONArray(c.bitrates)); put("defaultBitrate", c.defaultBitrate)
            })
        }
        arr.toString()
    }

    // ---------------------------------------------------- status & setup

    private fun granted(p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

    private val runtimePerms = buildList {
        add(Manifest.permission.READ_PHONE_STATE)
        add(Manifest.permission.READ_CALL_LOG)
        add(Manifest.permission.READ_CONTACTS)
        add(Manifest.permission.RECORD_AUDIO)
        @Suppress("DEPRECATION") add(Manifest.permission.PROCESS_OUTGOING_CALLS)
        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }

    @ReactMethod fun status(promise: Promise) = bg(promise) {
        val pm = ctx.getSystemService(PowerManager::class.java)
        JSONObject().apply {
            val backend = Privileged.activeBackendId()
            put("backend", backend ?: JSONObject.NULL)
            put("ready", backend != null)
            put("step", HelperManager.step.name)
            put("message", HelperManager.message)
            put("autoClick", AutoSetupService.running)
            put("canRestart", HelperManager.canWriteSettings(ctx))
            put("developer", HelperManager.developerOn(ctx))
            put("hideDeveloper", HelperManager.hideDeveloper(ctx))
            put("wifi", HelperManager.wifi(ctx))
            put("enabled", HelperManager.enabled(ctx))
            put("batteryUnrestricted", pm.isIgnoringBatteryOptimizations(ctx.packageName))
            put("permissions", JSONObject().apply { runtimePerms.forEach { put(it.substringAfterLast('.'), granted(it)) } })
        }.toString()
    }

    @ReactMethod fun startHelper(promise: Promise) { promise.resolve(HelperService.send(ctx, HelperService.ACTION_START)) }

    @ReactMethod fun stopHelper(promise: Promise) = bg(promise) {
        HelperManager.stop(ctx)
        HelperService.stop(ctx)
        true
    }

    @ReactMethod fun setDeveloper(on: Boolean, promise: Promise) = bg(promise) {
        val ok = HelperManager.setDeveloper(ctx, on)
        if (ok && !on) HelperService.stop(ctx)
        ok
    }

    @ReactMethod fun setHideDeveloper(on: Boolean, promise: Promise) = bg(promise) {
        HelperManager.setHideDeveloper(ctx, on)
        true
    }

    @ReactMethod fun accessStatus(promise: Promise) = bg(promise) {
        JSONObject()
            .put("unlocked", AccessGate.isUnlocked(ctx))
            .put("remainingCalls", AccessGate.remainingCalls(ctx))
            .put("trialLimit", AccessGate.FREE_CALL_LIMIT)
            .put("deviceCode", AccessGate.getDeviceCode(ctx))
            .put("hwId", AccessGate.getHwId(ctx))
            .put("trialCount", AccessGate.recordedCount(ctx))
            .put("expiresAt", AccessGate.serverExpiresAt(ctx))
            .toString()
    }

    @ReactMethod fun setServerAccess(unlocked: Boolean, expiresAtMs: Double, promise: Promise) = bg(promise) {
        AccessGate.setServerAccess(ctx, unlocked, expiresAtMs.toLong())
        true
    }

    @ReactMethod fun encryptE2EE(publicKeyBase64: String, plaintext: String, promise: Promise) = bg(promise) {
        val keyBytes = android.util.Base64.decode(publicKeyBase64.trim(), android.util.Base64.DEFAULT)
        val pubKey = java.security.KeyFactory.getInstance("RSA")
            .generatePublic(java.security.spec.X509EncodedKeySpec(keyBytes))
        val aesGen = javax.crypto.KeyGenerator.getInstance("AES")
        aesGen.init(256)
        val aesKey = aesGen.generateKey()
        val iv = ByteArray(12).also { java.security.SecureRandom().nextBytes(it) }
        val aesCipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
        aesCipher.init(javax.crypto.Cipher.ENCRYPT_MODE, aesKey, javax.crypto.spec.GCMParameterSpec(128, iv))
        val ct = aesCipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        val rsaCipher = javax.crypto.Cipher.getInstance("RSA/ECB/OAEPPadding")
        rsaCipher.init(
            javax.crypto.Cipher.ENCRYPT_MODE,
            pubKey,
            javax.crypto.spec.OAEPParameterSpec(
                "SHA-256",
                "MGF1",
                java.security.spec.MGF1ParameterSpec.SHA256,
                javax.crypto.spec.PSource.PSpecified.DEFAULT,
            ),
        )
        val wrappedKey = rsaCipher.doFinal(aesKey.encoded)
        JSONObject()
            .put("wrappedKey", android.util.Base64.encodeToString(wrappedKey, android.util.Base64.NO_WRAP))
            .put("iv", android.util.Base64.encodeToString(iv, android.util.Base64.NO_WRAP))
            .put("ct", android.util.Base64.encodeToString(ct, android.util.Base64.NO_WRAP))
            .toString()
    }

    @ReactMethod fun openScreen(name: String) {
        HelperManager.open(ctx, when (name) {
            "accessibility" -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            "developer" -> Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
            "wifi" -> Settings.ACTION_WIFI_SETTINGS
            else -> Settings.ACTION_DEVICE_INFO_SETTINGS
        })
    }

    /**
     * Uses the privileged shell to configure everything in one go: runtime permissions,
     * battery optimisation exemption, and background-start app-ops.
     */
    @ReactMethod fun oneTapSetup(promise: Promise) = bg(promise) {
        val svc = Privileged.connect(ctx) ?: throw IllegalStateException("The recorder is not running. Press Start")
        val pkg = ctx.packageName
        val log = JSONArray()
        fun run(label: String, cmd: String) {
            val out = svc.exec(cmd).trim()
            log.put(JSONObject().put("step", label).put("ok", !out.contains("Exception") && !out.startsWith("error")).put("output", out.take(300)))
        }
        runtimePerms.forEach { run("Grant ${it.substringAfterLast('.')}", "pm grant $pkg $it") }
        run("Battery: unrestricted", "dumpsys deviceidle whitelist +$pkg")
        run("Allow background start", "appops set $pkg RUN_ANY_IN_BACKGROUND allow")
        run("Allow run in background", "appops set $pkg RUN_IN_BACKGROUND allow")
        run("Allow display over apps", "appops set $pkg SYSTEM_ALERT_WINDOW allow")
        log.toString()
    }

    @ReactMethod fun shellExec(command: String, promise: Promise) = bg(promise) {
        val svc = Privileged.connect(ctx) ?: throw IllegalStateException("The recorder is not running. Press Start")
        svc.exec(command)
    }

    @ReactMethod fun probe(promise: Promise) = bg(promise) {
        val svc = Privileged.connect(ctx) ?: throw IllegalStateException("The recorder is not running. Press Start")
        val rate = 48_000
        val arr = JSONArray()
        for ((name, src) in listOf(
            "Voice call (both sides)" to MediaRecorder.AudioSource.VOICE_CALL,
            "Uplink (your voice)" to MediaRecorder.AudioSource.VOICE_UPLINK,
            "Downlink (caller)" to MediaRecorder.AudioSource.VOICE_DOWNLINK,
            "Voice communication (mic)" to MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        )) {
            val r = svc.probe(src, rate)
            arr.put(JSONObject().put("source", name).put("open", r >= 0).put("nonZero", r.coerceAtLeast(0))
                .put("error", if (r < 0) svc.lastError() else JSONObject.NULL))
        }
        JSONObject().put("uid", svc.uid()).put("sources", arr).toString()
    }

    @ReactMethod fun openBatterySettings() {
        val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { ctx.startActivity(i) }
    }

    // --------------------------------------------------- live recording

    @ReactMethod fun recordNow() { CallRecordingService.recordNow(ctx) }
    @ReactMethod fun recordVoiceNote() { CallRecordingService.recordVoiceNote(ctx) }
    @ReactMethod fun stopNow() { CallRecordingService.stopNow(ctx) }
    @ReactMethod fun pause() { CallRecordingService.pause(ctx) }
    @ReactMethod fun resume() { CallRecordingService.resume(ctx) }
    @ReactMethod fun discard() { CallRecordingService.discard(ctx) }

    private fun liveJson(): String {
        val live = CallRecordingService.current ?: return "null"
        val s = live.session
        return JSONObject().apply {
            put("direction", live.direction)
            put("number", live.number ?: JSONObject.NULL)
            put("name", live.name ?: JSONObject.NULL)
            put("inCall", live.inCall)
            put("waitingForAnswer", live.waitingForAnswer)
            put("recording", s != null)
            put("paused", s?.paused == true)
            put("elapsedMs", live.recordingStartedAt?.let { System.currentTimeMillis() - it } ?: 0)
            put("levelYou", (s?.levelYou ?: 0f).toDouble())
            put("levelCaller", (s?.levelCaller ?: 0f).toDouble())
            put("captureMode", s?.captureMode ?: JSONObject.NULL)
            put("codec", s?.codec?.label ?: JSONObject.NULL)
            put("sampleRate", s?.sampleRate ?: 0)
        }.toString()
    }

    @ReactMethod fun live(promise: Promise) { promise.resolve(liveJson()) }

    private val liveTicker = object : Runnable {
        override fun run() {
            emit("live", liveJson())
            main.postDelayed(this, 120)
        }
    }

    // ------------------------------------------------------ recordings

    @ReactMethod fun list(promise: Promise) = bg(promise) { RecordingRepository.list(ctx).toString() }

    @ReactMethod fun update(id: String, patch: String, promise: Promise) = bg(promise) {
        RecordingRepository.update(ctx, id, JSONObject(patch))?.toString()
    }

    @ReactMethod fun remove(idsJson: String, promise: Promise) = bg(promise) {
        val arr = JSONArray(idsJson)
        RecordingRepository.delete(ctx, (0 until arr.length()).map { arr.getString(it) })
    }

    private fun fileOf(id: String): File =
        File(RecordingRepository.get(ctx, id)?.optString("path") ?: throw IllegalArgumentException("Recording not found"))

    @ReactMethod fun exportToMusic(id: String, promise: Promise) = bg(promise) {
        val uri = Exporter.exportToMusic(ctx, fileOf(id))
        RecordingRepository.update(ctx, id, JSONObject().put("exportedUri", uri))
        uri
    }

    @ReactMethod fun exportAll(promise: Promise) = bg(promise) {
        val arr = RecordingRepository.list(ctx)
        var n = 0
        for (i in 0 until arr.length()) {
            val e = arr.getJSONObject(i)
            runCatching {
                val uri = Exporter.exportToMusic(ctx, File(e.getString("path")))
                RecordingRepository.update(ctx, e.getString("id"), JSONObject().put("exportedUri", uri))
                n++
            }
        }
        n
    }

    @ReactMethod fun share(id: String, promise: Promise) = bg(promise) {
        val chooser = Intent.createChooser(Exporter.shareIntent(ctx, fileOf(id)), "Share recording")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(chooser)
        true
    }

    @ReactMethod fun shareTranscript(format: String, text: String, promise: Promise) = bg(promise) {
        require(format in setOf("txt", "md", "srt", "vtt", "json")) { "Unsupported transcript format" }
        val directory = File(ctx.cacheDir, "transcript-exports").apply { mkdirs() }
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        directory.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.delete() }
        val file = File.createTempFile("DOT-transcript-", ".$format", directory)
        file.writeText(text)
        val intent = Exporter.shareIntent(ctx, file).apply {
            clipData = android.content.ClipData.newRawUri(file.name, Exporter.contentUri(ctx, file))
        }
        ctx.startActivity(Intent.createChooser(intent, "Export transcript").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }

    @ReactMethod fun openWith(id: String, promise: Promise) = bg(promise) {
        ctx.startActivity(Intent.createChooser(Exporter.openWithIntent(ctx, fileOf(id)), "Open with")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }

    @ReactMethod fun waveform(id: String, buckets: Double, promise: Promise) = bg(promise) {
        PcmDecoder.waveform(fileOf(id), buckets.toInt().coerceIn(16, 400)).toString()
    }

    @ReactMethod fun toWav16k(id: String, promise: Promise) = bg(promise) {
        val out = File(ctx.cacheDir, "stt_$id.wav")
        PcmDecoder.toWav16kMono(fileOf(id), out)
        out.absolutePath
    }

    @ReactMethod fun consentLog(promise: Promise) = bg(promise) { ConsentNotice.readLog(ctx).toString() }

    @ReactMethod fun storage(promise: Promise) = bg(promise) {
        val st = StatFs(ctx.filesDir.absolutePath)
        JSONObject().apply {
            put("usedBytes", RecordingRepository.totalBytes(ctx))
            put("count", RecordingRepository.list(ctx).length())
            put("freeBytes", st.availableBytes)
            put("folder", "Music/CallRecorder")
        }.toString()
    }

    @ReactMethod fun consumeLaunchRecording(promise: Promise) {
        promise.resolve(MainActivity.pendingRecordingId)
        MainActivity.pendingRecordingId = null
    }

    @ReactMethod fun pendingPrompts(promise: Promise) = bg(promise) {
        PendingPrompts.list(ctx).toString()
    }

    @ReactMethod fun clearPrompt(promptId: String, promise: Promise) = bg(promise) {
        PendingPrompts.remove(ctx, promptId)
        true
    }

    // ----------------------------------------------------------- player

    private var player: MediaPlayer? = null
    private var playingId: String? = null

    private fun playerJson(state: String): String {
        val p = player
        return JSONObject().apply {
            put("id", playingId ?: JSONObject.NULL)
            put("state", state)
            put("positionMs", runCatching { p?.currentPosition ?: 0 }.getOrDefault(0))
            put("durationMs", runCatching { p?.duration ?: 0 }.getOrDefault(0))
        }.toString()
    }

    private val playerTicker = object : Runnable {
        override fun run() {
            val p = player ?: return
            if (runCatching { p.isPlaying }.getOrDefault(false)) {
                emit("player", playerJson("playing"))
                main.postDelayed(this, 200)
            }
        }
    }

    @ReactMethod fun play(id: String, startMs: Double, speed: Double, promise: Promise) {
        main.post {
            try {
                player?.release()
                playingId = id
                player = MediaPlayer().apply {
                    setDataSource(fileOf(id).absolutePath)
                    setOnCompletionListener { emit("player", playerJson("ended")) }
                    prepare()
                    if (startMs > 0) seekTo(startMs.toInt())
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && speed != 1.0) {
                        playbackParams = PlaybackParams().setSpeed(speed.toFloat())
                    }
                    start()
                }
                emit("player", playerJson("playing"))
                main.removeCallbacks(playerTicker); main.post(playerTicker)
                promise.resolve(player?.duration ?: 0)
            } catch (t: Throwable) {
                promise.reject("PLAYER", t.message ?: "Cannot play", t)
            }
        }
    }

    @ReactMethod fun playerPause() {
        main.post {
            runCatching { player?.pause() }
            emit("player", playerJson("paused"))
        }
    }

    @ReactMethod fun playerResume() {
        main.post {
            runCatching { player?.start() }
            emit("player", playerJson("playing"))
            main.removeCallbacks(playerTicker); main.post(playerTicker)
        }
    }

    @ReactMethod fun playerSeek(ms: Double) {
        main.post {
            runCatching { player?.seekTo(ms.toInt()) }
            emit("player", playerJson(if (player?.isPlaying == true) "playing" else "paused"))
        }
    }

    @ReactMethod fun playerSpeed(speed: Double) {
        main.post {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) runCatching {
                val p = player ?: return@runCatching
                val wasPlaying = p.isPlaying
                p.playbackParams = p.playbackParams.setSpeed(speed.toFloat())
                if (!wasPlaying) p.pause()
            }
        }
    }

    @ReactMethod fun playerStop() {
        main.post {
            player?.let { runCatching { it.stop() }; it.release() }
            player = null
            emit("player", playerJson("stopped"))
            playingId = null
        }
    }

    // -------------------------------------------------------- lifecycle

    override fun onHostResume() {
        main.removeCallbacks(liveTicker); main.post(liveTicker)
    }

    override fun onHostPause() {
        main.removeCallbacks(liveTicker)
        io.execute { runCatching { discardQuestion() } }
    }

    override fun onHostDestroy() {
        main.removeCallbacks(liveTicker)
        player?.release(); player = null
    }

    override fun invalidate() {
        ctx.removeActivityEventListener(notificationListener)
        RecordingRepository.removeListener(repoListener)
        PendingPrompts.removeListener(promptListener)
        main.removeCallbacks(liveTicker)
        io.execute { runCatching { discardQuestion() } }
        super.invalidate()
    }
}
