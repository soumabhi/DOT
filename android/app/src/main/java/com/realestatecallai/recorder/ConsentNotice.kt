package com.realestatecallai.recorder

import android.content.Context
import android.media.AudioAttributes
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * Optional recording notice (Settings → Consent). It is spoken on this phone and shown as a
 * notification to read out. Android gives apps no way to play audio into a call, so the other
 * person may not hear the spoken version.
 */
object ConsentNotice {
    private val TEXT = mapOf(
        "en-IN" to "Please note, this call is being recorded for my notes and may be processed by AI. Please tell me now if you do not agree.",
        "hi-IN" to "कृपया ध्यान दें, यह कॉल मेरे नोट्स के लिए रिकॉर्ड की जा रही है और AI से प्रोसेस हो सकती है। अगर आप सहमत नहीं हैं तो अभी बताएं।",
        "or-IN" to "ଦୟାକରି ଧ୍ୟାନ ଦିଅନ୍ତୁ, ଏହି କଲ୍ ମୋ ନୋଟ୍ ପାଇଁ ରେକର୍ଡ ହେଉଛି ଏବଂ AI ଦ୍ୱାରା ପ୍ରକ୍ରିୟା ହୋଇପାରେ। ଆପଣ ସହମତ ନୁହଁନ୍ତି ତେବେ ଏବେ କୁହନ୍ତୁ।",
    )

    fun text(lang: String) = TEXT[lang] ?: TEXT.getValue("en-IN")

    private var tts: TextToSpeech? = null

    fun start(ctx: Context, lang: String, number: String?) {
        val app = ctx.applicationContext
        Notifs.consent(app, text(lang))
        Handler(Looper.getMainLooper()).post {
            stop()
            var engine: TextToSpeech? = null
            engine = TextToSpeech(app) { status ->
                val e = engine
                if (status != TextToSpeech.SUCCESS || e == null) {
                    log(app, lang, number, false)
                    return@TextToSpeech
                }
                var used = lang
                if (e.setLanguage(Locale.forLanguageTag(lang)) < TextToSpeech.LANG_AVAILABLE) {
                    used = "en-IN"
                    e.setLanguage(Locale.forLanguageTag(used))
                }
                e.setAudioAttributes(
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
                )
                e.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) {
                        log(app, used, number, true)
                        Handler(Looper.getMainLooper()).post { if (tts === e) stop() }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String?) { log(app, used, number, false) }
                })
                e.speak(text(used), TextToSpeech.QUEUE_FLUSH, null, "consent")
            }
            tts = engine
        }
    }

    fun stop() {
        tts?.let { runCatching { it.stop() }; it.shutdown() }
        tts = null
    }

    private fun logFile(ctx: Context) = File(ctx.filesDir, "consent_log.jsonl")

    /** "spokenOnPhone" means this phone said it, not that the other person heard or agreed. */
    @Synchronized
    private fun log(ctx: Context, lang: String, number: String?, spoken: Boolean) {
        val o = JSONObject().put("at", System.currentTimeMillis()).put("language", lang)
            .put("number", number ?: JSONObject.NULL).put("spokenOnPhone", spoken)
        runCatching { logFile(ctx).appendText(o.toString() + "\n") }
    }

    @Synchronized
    fun readLog(ctx: Context): JSONArray {
        val out = JSONArray()
        if (logFile(ctx).exists()) logFile(ctx).readLines().takeLast(200).reversed().forEach { l ->
            runCatching { out.put(JSONObject(l)) }
        }
        return out
    }
}
