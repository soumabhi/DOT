package com.realestatecallai.recorder

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** All recorder settings, stored natively so background call handling can read them. */
data class RecorderConfig(
    // Auto-record
    val recordMode: String = "auto",              // auto | ask
    val callWaitingMode: String = "ask",          // ask | keep_both
    val transcriptMode: String = "auto",           // ask | auto | off
    val cloudTranscriptReady: Boolean = false,
    val autoIncoming: Boolean = true,
    val autoOutgoing: Boolean = true,
    val skipContacts: String = "none",            // none | all | selected
    val skippedNumbers: List<String> = emptyList(),
    val skipUnknown: Boolean = false,
    val skipPrivate: Boolean = false,
    val startDelaySec: Int = 0,
    val minDurationSec: Int = 3,
    // Audio
    val captureMode: String = "mixed",            // mixed (voice call) | stereo (uplink+downlink) | micdown
    val codec: String = "opus",                   // aac | he_aac | opus | amr_wb | amr_nb | wav (Opus: best tested on the owner's phone)
    val bitrate: Int = 64_000,
    val sampleRate: Int = 48_000,
    val channels: String = "stereo",              // stereo | mono
    val gainYouDb: Int = 0,
    val gainCallerDb: Int = 3,
    // Files
    val fileNameTemplate: String = "{date}_{time}_{name}_{direction}",
    val autoExport: Boolean = false,
    val autoDeleteDays: Int = 0,
    // Notifications
    val notifyAfterCall: Boolean = true,
    val askToRecordWhenOff: Boolean = true,
    val vibrateOnStart: Boolean = false,
    // Calls
    val skipRinging: Boolean = true,
    val consentNotice: Boolean = false,
    val consentLanguage: String = "hi-IN",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("recordMode", recordMode)
        put("callWaitingMode", callWaitingMode)
        put("transcriptMode", transcriptMode)
        put("cloudTranscriptReady", cloudTranscriptReady)
        put("autoIncoming", autoIncoming)
        put("autoOutgoing", autoOutgoing)
        put("skipContacts", skipContacts)
        put("skippedNumbers", JSONArray(skippedNumbers))
        put("skipUnknown", skipUnknown)
        put("skipPrivate", skipPrivate)
        put("startDelaySec", startDelaySec)
        put("minDurationSec", minDurationSec)
        put("captureMode", captureMode)
        put("codec", codec)
        put("bitrate", bitrate)
        put("sampleRate", sampleRate)
        put("channels", channels)
        put("gainYouDb", gainYouDb)
        put("gainCallerDb", gainCallerDb)
        put("fileNameTemplate", fileNameTemplate)
        put("autoExport", autoExport)
        put("autoDeleteDays", autoDeleteDays)
        put("notifyAfterCall", notifyAfterCall)
        put("askToRecordWhenOff", askToRecordWhenOff)
        put("vibrateOnStart", vibrateOnStart)
        put("skipRinging", skipRinging)
        put("consentNotice", consentNotice)
        put("consentLanguage", consentLanguage)
    }

    companion object {
        private const val PREFS = "recorder_config"
        private const val KEY = "config"

        private fun prefs(ctx: Context): SharedPreferences =
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        fun fromJson(o: JSONObject, base: RecorderConfig = RecorderConfig()): RecorderConfig {
            fun b(k: String, d: Boolean) = if (o.has(k)) o.optBoolean(k, d) else d
            fun i(k: String, d: Int) = if (o.has(k)) o.optInt(k, d) else d
            fun s(k: String, d: String) = if (o.has(k)) o.optString(k, d) else d
            val numbers = o.optJSONArray("skippedNumbers")?.let { arr ->
                (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotBlank() }
            } ?: base.skippedNumbers
            return RecorderConfig(
                recordMode = s("recordMode", base.recordMode),
                callWaitingMode = s("callWaitingMode", base.callWaitingMode),
                transcriptMode = s("transcriptMode", base.transcriptMode),
                cloudTranscriptReady = b("cloudTranscriptReady", base.cloudTranscriptReady),
                autoIncoming = b("autoIncoming", base.autoIncoming),
                autoOutgoing = b("autoOutgoing", base.autoOutgoing),
                skipContacts = s("skipContacts", base.skipContacts),
                skippedNumbers = numbers,
                skipUnknown = b("skipUnknown", base.skipUnknown),
                skipPrivate = b("skipPrivate", base.skipPrivate),
                startDelaySec = i("startDelaySec", base.startDelaySec).coerceIn(0, 30),
                minDurationSec = i("minDurationSec", base.minDurationSec).coerceIn(0, 120),
                captureMode = s("captureMode", base.captureMode),
                codec = s("codec", base.codec),
                bitrate = i("bitrate", base.bitrate),
                sampleRate = i("sampleRate", base.sampleRate),
                channels = s("channels", base.channels),
                gainYouDb = i("gainYouDb", base.gainYouDb).coerceIn(-6, 18),
                gainCallerDb = i("gainCallerDb", base.gainCallerDb).coerceIn(-6, 18),
                fileNameTemplate = s("fileNameTemplate", base.fileNameTemplate),
                autoExport = b("autoExport", base.autoExport),
                autoDeleteDays = i("autoDeleteDays", base.autoDeleteDays).coerceIn(0, 3650),
                notifyAfterCall = b("notifyAfterCall", base.notifyAfterCall),
                askToRecordWhenOff = b("askToRecordWhenOff", base.askToRecordWhenOff),
                vibrateOnStart = b("vibrateOnStart", base.vibrateOnStart),
                skipRinging = b("skipRinging", base.skipRinging),
                consentNotice = b("consentNotice", base.consentNotice),
                consentLanguage = s("consentLanguage", base.consentLanguage),
            )
        }

        fun load(ctx: Context): RecorderConfig {
            val raw = prefs(ctx).getString(KEY, null) ?: return RecorderConfig()
            return runCatching { fromJson(JSONObject(raw)) }.getOrDefault(RecorderConfig())
        }

        fun update(ctx: Context, patch: JSONObject): RecorderConfig {
            val next = fromJson(patch, load(ctx))
            prefs(ctx).edit().putString(KEY, next.toJson().toString()).apply()
            return next
        }
    }
}
