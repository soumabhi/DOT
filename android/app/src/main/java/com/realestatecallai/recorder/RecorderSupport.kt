package com.realestatecallai.recorder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import com.realestatecallai.MainActivity
import com.realestatecallai.R
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object Notifs {
    const val CH_RECORDING = "recording"
    const val CH_SAVED = "saved"
    const val CH_TRANSCRIPTION = "transcription_review"
    const val ID_ONGOING = 7101
    const val ID_SAVED_BASE = 7200

    fun ensureChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CH_RECORDING, "Call recording", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while a call is being recorded"
                setShowBadge(false)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_SAVED, "Saved recordings", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "After a call: play, share or delete the recording"
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_TRANSCRIPTION, "Transcription prompts", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Ask whether to transcribe a saved recording"
            }
        )
    }

    private fun flags() = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    fun openApp(ctx: Context, recordingId: String? = null): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            recordingId?.let { putExtra(MainActivity.EXTRA_OPEN_RECORDING, it) }
        }
        return PendingIntent.getActivity(ctx, (recordingId ?: "app").hashCode(), i, flags())
    }

    fun serviceAction(ctx: Context, action: String, extra: String? = null): PendingIntent {
        val i = Intent(ctx, CallRecordingService::class.java).setAction(action)
        extra?.let { i.putExtra(CallRecordingService.EXTRA_ID, it) }
        return PendingIntent.getService(ctx, (action + extra).hashCode(), i, flags())
    }

    fun ongoing(
        ctx: Context,
        title: String,
        text: String,
        startedAt: Long?,
        recording: Boolean,
        paused: Boolean,
    ): Notification {
        val b = NotificationCompat.Builder(ctx, CH_RECORDING)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(openApp(ctx))
            .setColor(0xFFE5484D.toInt())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        if (recording && startedAt != null && !paused) {
            b.setUsesChronometer(true).setWhen(startedAt).setShowWhen(true)
        }
        if (recording) {
            if (paused) b.addAction(0, "Resume", serviceAction(ctx, CallRecordingService.ACTION_RESUME))
            else b.addAction(0, "Pause", serviceAction(ctx, CallRecordingService.ACTION_PAUSE))
            b.addAction(0, "Stop", serviceAction(ctx, CallRecordingService.ACTION_STOP))
            b.addAction(0, "Discard", serviceAction(ctx, CallRecordingService.ACTION_DISCARD))
        } else {
            b.addAction(0, "Record", serviceAction(ctx, CallRecordingService.ACTION_RECORD))
        }
        return b.build()
    }

    fun saved(ctx: Context, entry: JSONObject, savedActions: Boolean, offerTranscript: Boolean) {
        val id = entry.optString("id")
        val file = File(entry.optString("path"))
        val share = Intent.createChooser(Exporter.shareIntent(ctx, file), "Share recording").apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        val captureIssue = when {
            entry.optBoolean("silentYou") && entry.optBoolean("silentCaller") -> "Both channels were silent."
            entry.optBoolean("silentCaller") -> "The caller channel was silent."
            entry.optBoolean("silentYou") -> "Your channel was silent."
            entry.optBoolean("oneSided") -> "One side only."
            else -> null
        }
        val n = NotificationCompat.Builder(ctx, if (offerTranscript) CH_TRANSCRIPTION else CH_SAVED)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle("Saved · ${entry.optString("displayName")}")
            .setContentText(
                "${Fmt.duration(entry.optLong("durationMs"))} · ${entry.optString("codecLabel")}" +
                    if (entry.optBoolean("oneSided")) " · one side only" else ""
            )
            .setAutoCancel(true)
            .setContentIntent(openApp(ctx, if (offerTranscript) "transcript:$id" else id))
            .setColor(0xFF2F6FED.toInt())
        if (offerTranscript) {
            val question = if (entry.optString("direction") == "manual")
                "Transcribe this voice note?" else "Do you want to transcribe this call?"
            n.setContentTitle(question)
                .setContentText(captureIssue ?: "Recording saved. Tap to review.")
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .addAction(0, "Review transcription", openApp(ctx, "transcript:$id"))
        }
        if (savedActions) {
            n.addAction(0, "Share", PendingIntent.getActivity(ctx, ("share$id").hashCode(), share, flags()))
                .addAction(0, "Delete", serviceAction(ctx, CallRecordingService.ACTION_DELETE, id))
        }
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.notify(ID_SAVED_BASE + (id.hashCode() and 0xfff), n.build())
    }

    fun consent(ctx: Context, text: String) {
        val n = NotificationCompat.Builder(ctx, CH_SAVED)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle("Tell the other person")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setTimeoutAfter(60_000)
            .build()
        ctx.getSystemService(NotificationManager::class.java).notify(ID_SAVED_BASE - 2, n)
    }

    fun problem(ctx: Context, title: String, text: String) {
        val n = NotificationCompat.Builder(ctx, CH_SAVED)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(openApp(ctx))
            .build()
        ctx.getSystemService(NotificationManager::class.java).notify(ID_SAVED_BASE - 1, n)
    }
}

object Fmt {
    fun duration(ms: Long): String {
        val s = ms / 1000
        return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, (s / 60) % 60, s % 60)
        else "%d:%02d".format(s / 60, s % 60)
    }

    private fun safe(s: String) = s.replace(Regex("[\\\\/:*?\"<>|\\s]+"), "_").trim('_').take(60)

    fun fileName(template: String, startedAt: Long, name: String?, number: String?, direction: String): String {
        val d = Date(startedAt)
        val dir = when (direction) { "in" -> "Incoming"; "out" -> "Outgoing"; else -> "Manual" }
        val base = template
            .replace("{date}", SimpleDateFormat("yyyy-MM-dd", Locale.US).format(d))
            .replace("{time}", SimpleDateFormat("HH-mm-ss", Locale.US).format(d))
            .replace("{name}", safe(name ?: number ?: "Unknown"))
            .replace("{number}", safe(number ?: "Unknown"))
            .replace("{direction}", dir)
        return safe(base).ifBlank { "recording_$startedAt" }
    }
}

object Exporter {
    private fun authority(ctx: Context) = "${ctx.packageName}.files"

    fun contentUri(ctx: Context, file: File): Uri = FileProvider.getUriForFile(ctx, authority(ctx), file)

    fun mime(file: File): String = when (file.extension.lowercase()) {
        "m4a" -> "audio/mp4"
        "ogg" -> "audio/ogg"
        "amr" -> "audio/amr"
        "wav" -> "audio/wav"
        "txt", "srt" -> "text/plain"
        "md" -> "text/markdown"
        "vtt" -> "text/vtt"
        "json" -> "application/json"
        else -> "audio/*"
    }

    fun shareIntent(ctx: Context, file: File): Intent = Intent(Intent.ACTION_SEND).apply {
        type = mime(file)
        putExtra(Intent.EXTRA_STREAM, contentUri(ctx, file))
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    fun openWithIntent(ctx: Context, file: File): Intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri(ctx, file), mime(file))
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** Copies a recording to Music/CallRecorder (visible in file managers). Returns the content Uri. */
    fun exportToMusic(ctx: Context, file: File): String {
        val resolver = ctx.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Audio.Media.DISPLAY_NAME, file.name)
                put(MediaStore.Audio.Media.MIME_TYPE, mime(file))
                put(MediaStore.Audio.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MUSIC}/CallRecorder")
                put(MediaStore.Audio.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create file in Music")
            resolver.openOutputStream(uri)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
            values.clear()
            values.put(MediaStore.Audio.Media.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            return uri.toString()
        }
        @Suppress("DEPRECATION")
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), "CallRecorder").apply { mkdirs() }
        val dest = File(dir, file.name)
        file.copyTo(dest, overwrite = true)
        return Uri.fromFile(dest).toString()
    }
}
