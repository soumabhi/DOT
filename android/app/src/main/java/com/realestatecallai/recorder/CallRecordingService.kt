package com.realestatecallai.recorder

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.content.ContextCompat
import com.realestatecallai.privileged.Privileged
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Foreground service alive only during a call (or a manual recording).
 * Decides whether to auto-record, runs the [RecordingSession], and saves the result.
 */
class CallRecordingService : Service() {

    companion object {
        const val ACTION_CALL_STARTED = "rec.CALL_STARTED"
        const val ACTION_CALL_WAITING = "rec.CALL_WAITING"
        const val ACTION_SECOND_CALL = "rec.SECOND_CALL"
        const val ACTION_CALL_ENDED = "rec.CALL_ENDED"
        const val ACTION_RECORD = "rec.RECORD"
        private const val ACTION_VOICE_NOTE = "rec.VOICE_NOTE"
        const val ACTION_STOP = "rec.STOP"
        const val ACTION_PAUSE = "rec.PAUSE"
        const val ACTION_RESUME = "rec.RESUME"
        const val ACTION_DISCARD = "rec.DISCARD"
        const val ACTION_DELETE = "rec.DELETE"
        const val EXTRA_DIRECTION = "direction"
        const val EXTRA_NUMBER = "number"
        const val EXTRA_ID = "id"

        /** Live state for the UI. */
        @Volatile var current: Live? = null
            private set

        data class Live(
            var direction: String,
            var number: String?,
            var name: String?,
            var callStartedAt: Long,
            var session: RecordingSession? = null,
            var recordingStartedAt: Long? = null,
            var inCall: Boolean = true,
            @Volatile var waitingForAnswer: Boolean = false,
            var recordWhenAnswered: Boolean = false,
            var hadCallWaiting: Boolean = false,
            val savedIds: MutableList<String> = mutableListOf(),
        )

        private fun send(ctx: Context, action: String, block: Intent.() -> Unit = {}) {
            val i = Intent(ctx, CallRecordingService::class.java).setAction(action).apply(block)
            try {
                ContextCompat.startForegroundService(ctx, i)
            } catch (t: Throwable) {
                Notifs.ensureChannels(ctx)
                Notifs.problem(
                    ctx, "Call not recorded",
                    "Android blocked the recorder from starting in the background. Open the app → Tools → " +
                        "\"One-tap setup\" to allow background start (battery optimisation off)."
                )
            }
        }

        fun callStarted(ctx: Context, direction: String, number: String?) = send(ctx, ACTION_CALL_STARTED) {
            putExtra(EXTRA_DIRECTION, direction); putExtra(EXTRA_NUMBER, number)
        }

        fun callWaiting(ctx: Context, number: String?) = send(ctx, ACTION_CALL_WAITING) {
            putExtra(EXTRA_NUMBER, number)
        }

        fun secondCallAnswered(ctx: Context, number: String?) = send(ctx, ACTION_SECOND_CALL) {
            putExtra(EXTRA_NUMBER, number)
        }

        fun callEnded(ctx: Context) = send(ctx, ACTION_CALL_ENDED)
        fun recordNow(ctx: Context) = send(ctx, ACTION_RECORD)
        fun recordVoiceNote(ctx: Context) = send(ctx, ACTION_VOICE_NOTE)
        fun stopNow(ctx: Context) = send(ctx, ACTION_STOP)
        fun pause(ctx: Context) = send(ctx, ACTION_PAUSE)
        fun resume(ctx: Context) = send(ctx, ACTION_RESUME)
        fun discard(ctx: Context) = send(ctx, ACTION_DISCARD)
    }

    private lateinit var worker: Handler
    private lateinit var thread: HandlerThread
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifs.ensureChannels(this)
        thread = HandlerThread("call-recorder").apply { start() }
        worker = Handler(thread.looper)
    }

    override fun onDestroy() {
        thread.quitSafely()
        super.onDestroy()
    }

    private fun goForeground(title: String, text: String) {
        val live = current
        val n = Notifs.ongoing(
            this, title, text, live?.recordingStartedAt,
            recording = live?.session != null, paused = live?.session?.paused == true,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(Notifs.ID_ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(Notifs.ID_ONGOING, n)
        }
    }

    private fun refreshNotification() {
        val live = current ?: return
        val who = live.name ?: live.number ?: if (live.direction == "manual") "Voice note" else "Call"
        val s = live.session
        val (title, text) = when {
            live.waitingForAnswer -> "Calling $who" to
                if (live.recordWhenAnswered) "Recording will start when the call connects" else "Waiting for the call to connect"
            s == null -> "Call with $who" to "Not recording · tap Record to start"
            s.paused -> "Paused · $who" to "Recording paused"
            else -> "Recording · $who" to describe(s)
        }
        getSystemService(NotificationManager::class.java)
            .notify(Notifs.ID_ONGOING, Notifs.ongoing(this, title, text, live.recordingStartedAt, s != null, s?.paused == true))
    }

    private fun describe(s: RecordingSession): String {
        val mode = when (s.captureMode) {
            "stereo" -> "Both sides · stereo"
            "micdown" -> "Both sides · mic + line"
            "mixed" -> "Both sides · mixed"
            "voice-note" -> "Voice note · microphone"
            else -> "Microphone only"
        }
        return "$mode · ${s.codec.label}"
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Always satisfy the startForeground contract first.
        goForeground("Call recorder", "Preparing…")
        if (current != null) refreshNotification()
        when (intent?.action) {
            ACTION_CALL_STARTED -> onCallStarted(
                intent.getStringExtra(EXTRA_DIRECTION) ?: "in",
                intent.getStringExtra(EXTRA_NUMBER),
            )
            ACTION_CALL_WAITING -> worker.post { current?.hadCallWaiting = true }
            ACTION_SECOND_CALL -> {
                val num = intent.getStringExtra(EXTRA_NUMBER)
                worker.post { onSecondCallAnswered(num) }
            }
            ACTION_CALL_ENDED -> worker.post {
                if (current?.inCall == true) finish(save = true)
                else if (current == null) stopSelfSafely()
            }
            ACTION_RECORD -> worker.post {
                if (current?.inCall == true) startRecording(manualIfNoCall = false)
                else if (current == null) stopSelfSafely()
            }
            ACTION_VOICE_NOTE -> worker.post {
                if (current == null) startRecording(manualIfNoCall = true)
            }
            ACTION_STOP -> worker.post { finish(save = true, endCallSession = current?.inCall != true) }
            ACTION_DISCARD -> worker.post { finish(save = false, endCallSession = current?.inCall != true) }
            ACTION_PAUSE -> { current?.session?.paused = true; refreshNotification() }
            ACTION_RESUME -> { current?.session?.paused = false; refreshNotification() }
            ACTION_DELETE -> {
                intent.getStringExtra(EXTRA_ID)?.let { id ->
                    RecordingRepository.delete(this, listOf(id))
                    getSystemService(NotificationManager::class.java).cancel(Notifs.ID_SAVED_BASE + (id.hashCode() and 0xfff))
                }
                if (current == null) stopSelfSafely()
            }
            else -> if (current == null) stopSelfSafely()
        }
        return START_NOT_STICKY
    }

    private fun onCallStarted(direction: String, number: String?) {
        if (!AccessGate.canRecordCall(this)) {
            if (current == null) stopSelfSafely()
            return
        }
        if (current?.inCall == true) return
        if (current != null) finish(save = true, stopService = false)
        val cfg = RecorderConfig.load(this)
        val name = CallInfo.contactName(this, number)
        val live = Live(direction, number, name, System.currentTimeMillis(),
            waitingForAnswer = direction == "out" && cfg.skipRinging)
        current = live
        refreshNotification()
        val auto = cfg.recordMode != "ask" && when (direction) {
            "in" -> cfg.autoIncoming
            "out" -> cfg.autoOutgoing
            else -> false
        } && !Rules.excluded(this, cfg, number, numberKnown = number != null || direction == "in")
        if (live.waitingForAnswer && (auto || cfg.recordMode == "ask" || cfg.askToRecordWhenOff)) {
            live.recordWhenAnswered = auto
            refreshNotification()
            watchForAnswer(live, cfg.startDelaySec)
        } else if (auto) {
            val startedAt = live.callStartedAt
            worker.postDelayed({
                if (current === live && live.callStartedAt == startedAt) startRecording(manualIfNoCall = false)
            }, cfg.startDelaySec * 1000L)
        } else if (cfg.recordMode != "ask" && !cfg.askToRecordWhenOff) {
            current = null
            stopSelfSafely()
        }
    }

    private fun onSecondCallAnswered(number: String?) {
        val live = current ?: return
        live.hadCallWaiting = true
        val prevSession = live.session
        live.session = null
        ConsentNotice.stop()
        if (prevSession != null) {
            val res = prevSession.stop()
            persist(live, res)?.let { live.savedIds.add(it) }
        }
        live.direction = "in"
        live.number = number
        live.name = CallInfo.contactName(this, number)
        live.callStartedAt = System.currentTimeMillis()
        live.recordingStartedAt = null
        live.waitingForAnswer = false
        live.recordWhenAnswered = false
        refreshNotification()
        val cfg = RecorderConfig.load(this)
        if (cfg.recordMode != "ask" && cfg.autoIncoming && !Rules.excluded(this, cfg, number, numberKnown = true)) {
            startRecording(manualIfNoCall = false)
        }
    }

    private fun startRecording(manualIfNoCall: Boolean) {
        if (!manualIfNoCall && !AccessGate.canRecordCall(this)) {
            if (current == null) stopSelfSafely()
            return
        }
        var live = current
        if (live == null) {
            if (!manualIfNoCall) return
            live = Live("manual", null, null, System.currentTimeMillis(), inCall = false)
            current = live
        }
        if (live.session != null) return
        if (live.waitingForAnswer) {
            live.recordWhenAnswered = true
            refreshNotification()
            return
        }
        live.recordWhenAnswered = false
        val cfg = RecorderConfig.load(this)
        val tmp = File(RecordingRepository.dir(this), "rec_${System.currentTimeMillis()}.part.${Codec.from(cfg.codec).ext}")
        val session = RecordingSession(
            this, cfg, File(tmp.parentFile, tmp.name.replace(".part.", ".")), usePrivileged = live.inCall,
        )
        if (!session.start()) {
            Notifs.problem(this, "Could not record", "No audio source could be opened. Open the app and press Start.")
            if (!live.inCall) { current = null; stopSelfSafely() }
            return
        }
        live.session = session
        live.recordingStartedAt = System.currentTimeMillis()
        if (cfg.vibrateOnStart) vibrate()
        refreshNotification()
        if (!live.inCall) return
        if (cfg.consentNotice) ConsentNotice.start(this, cfg.consentLanguage, live.number)
    }

    /** Opens no audio source until telephony confirms an active outgoing conversation. */
    private fun watchForAnswer(live: Live, delaySeconds: Int) {
        Thread({
            val stateField = Regex("""mForegroundCallState\s*=\s*(-?\d+)""")
            while (current === live && live.waitingForAnswer) {
                val states = runCatching {
                    Privileged.connect(this)?.exec("dumpsys telephony.registry | grep mForegroundCallState")
                }.getOrNull().orEmpty()
                val foreground = stateField.findAll(states).mapNotNull { it.groupValues[1].toIntOrNull() }.toList()
                // 1 is active; 3 and 4 are dialling and alerting. Holding/background states do not establish an answer.
                if (foreground.any { it == 1 } && foreground.none { it == 3 || it == 4 }) {
                    worker.post {
                        if (current !== live || !live.waitingForAnswer) return@post
                        live.waitingForAnswer = false
                        refreshNotification()
                        if (live.recordWhenAnswered) {
                            val connectedCall = live.callStartedAt
                            worker.postDelayed({
                                if (current === live && live.callStartedAt == connectedCall && live.recordWhenAnswered) {
                                    startRecording(manualIfNoCall = false)
                                }
                            }, delaySeconds * 1000L)
                        }
                    }
                    return@Thread
                }
                Thread.sleep(300)
            }
        }, "answer-watch").start()
    }

    @Suppress("DEPRECATION")
    private fun vibrate() = runCatching {
        val v = getSystemService(Vibrator::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) v.vibrate(VibrationEffect.createOneShot(60, 120))
        else v.vibrate(60)
    }

    /** Stops the session and saves (or discards) it. */
    private fun finish(save: Boolean, endCallSession: Boolean = true, stopService: Boolean = true) {
        val live = current ?: run { stopSelfSafely(); return }
        val session = live.session
        live.recordWhenAnswered = false
        live.session = null
        ConsentNotice.stop()
        var savedId: String? = null
        if (session != null) {
            val result = session.stop()
            if (save) savedId = persist(live, result) else result.file.delete()
        }
        if (savedId != null) live.savedIds.add(savedId)
        if (endCallSession || !live.inCall) {
            val cfg = RecorderConfig.load(this)
            if (live.savedIds.size >= 2 && cfg.callWaitingMode == "ask") {
                PendingPrompts.addCallWaiting(this, live.savedIds.toList())
            } else if (savedId != null) {
                if (cfg.cloudTranscriptReady && cfg.transcriptMode == "auto") {
                    PendingPrompts.addTranscript(this, savedId, auto = true)
                    runCatching {
                        startService(Intent(this, AutoTranscriptService::class.java)
                            .putExtra(AutoTranscriptService.RECORDING_ID, savedId))
                    }.onFailure { android.util.Log.w("DOT", "Automatic transcript queued for the next app launch", it) }
                }
            }
            current = null
            if (stopService) stopSelfSafely()
        } else {
            live.recordingStartedAt = null
            refreshNotification()
        }
    }

    private fun persist(live: Live, r: RecordingSession.Result): String? {
        val cfg = RecorderConfig.load(this)
        if (!r.file.exists() || r.file.length() < 512) { r.file.delete(); return null }

        // The call log entry appears shortly after the call ends.
        var number = live.number
        var name = live.name
        if (live.direction != "manual") {
            repeat(6) {
                val last = CallInfo.lastCall(this, live.callStartedAt)
                if (last != null && last.number.isNotBlank()) {
                    number = number ?: last.number
                    name = name ?: last.name ?: CallInfo.contactName(this, last.number)
                    return@repeat
                }
                Thread.sleep(500)
            }
            // Re-check exclusions now that the number is known.
            if (live.number == null && number != null && Rules.excluded(this, cfg, number, numberKnown = true)) {
                r.file.delete(); return null
            }
        }
        if (r.durationMs < cfg.minDurationSec * 1000L) { r.file.delete(); return null }

        val baseName = Fmt.fileName(cfg.fileNameTemplate, live.recordingStartedAt ?: live.callStartedAt, name, number, live.direction)
        var dest = File(r.file.parentFile, "$baseName.${r.codec.ext}")
        var k = 2
        while (dest.exists()) dest = File(r.file.parentFile, "${baseName}_${k++}.${r.codec.ext}")
        if (!r.file.renameTo(dest)) dest = r.file

        val entry = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("path", dest.absolutePath)
            put("fileName", dest.name)
            put("displayName", name ?: number ?: if (live.direction == "manual") "Voice note" else "Unknown")
            put("contactName", name ?: JSONObject.NULL)
            put("number", number ?: JSONObject.NULL)
            put("direction", live.direction)
            put("startedAt", live.recordingStartedAt ?: live.callStartedAt)
            put("durationMs", r.durationMs)
            put("sizeBytes", dest.length())
            put("codec", r.codec.key)
            put("codecLabel", r.codec.label + if (r.bitrate > 0) " ${r.bitrate / 1000} kbps" else "")
            put("sampleRate", r.sampleRate)
            put("channels", r.outChannels)
            put("captureMode", r.captureMode)
            put("oneSided", r.oneSided)
            put("silentYou", r.silentYou)
            put("silentCaller", r.silentCaller)
            put("starred", false)
            put("note", "")
        }
        RecordingRepository.add(this, entry)
        if (live.direction != "manual") AccessGate.recordCompletedCall(this)
        if (cfg.autoExport) runCatching {
            RecordingRepository.update(this, entry.optString("id"), JSONObject().put("exportedUri", Exporter.exportToMusic(this, dest)))
        }
        val offerTranscript = cfg.cloudTranscriptReady && cfg.transcriptMode == "ask"
        if (cfg.notifyAfterCall || offerTranscript) {
            Notifs.saved(this, entry, cfg.notifyAfterCall, offerTranscript)
        }
        RecordingRepository.purgeOld(this, cfg.autoDeleteDays)
        return entry.optString("id")
    }

    private fun stopSelfSafely() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE)
        else @Suppress("DEPRECATION") stopForeground(true)
        stopSelf()
    }
}

object Rules {
    /** True when this number must not be recorded. */
    fun excluded(ctx: Context, cfg: RecorderConfig, number: String?, numberKnown: Boolean): Boolean {
        if (number.isNullOrBlank()) return numberKnown && cfg.skipPrivate
        if (cfg.skippedNumbers.any { CallInfo.sameNumber(it, number) }) return true
        val isContact = CallInfo.isContact(ctx, number)
        if (cfg.skipContacts == "all" && isContact) return true
        if (cfg.skipUnknown && !isContact) return true
        return false
    }
}
