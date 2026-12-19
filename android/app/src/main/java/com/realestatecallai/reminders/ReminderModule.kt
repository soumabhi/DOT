package com.realestatecallai.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.realestatecallai.MainActivity
import com.realestatecallai.R
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

private const val FIRE = "dot.reminder.FIRE"
private const val BACKUP = "dot.reminder.BACKUP"
private const val SNOOZE = "dot.reminder.SNOOZE"
private const val DONE = "dot.reminder.DONE"
private const val CHANNEL = "dot_reminder_alarms_v2"

private class ReminderStore(context: Context) : SQLiteOpenHelper(context, "dot_reminders.db", null, 2) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE reminders (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, due_at INTEGER NOT NULL,
            recording_id TEXT, exact_requested INTEGER NOT NULL,
            state TEXT NOT NULL, meeting_at INTEGER
        )""")
        db.execSQL("CREATE INDEX reminder_state_due ON reminders(state, due_at)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) db.execSQL("ALTER TABLE reminders ADD COLUMN meeting_at INTEGER")
    }

    fun rows(id: String? = null): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        val where = if (id == null) "state != 'done'" else "id = ?"
        readableDatabase.query("reminders", null, where, id?.let { arrayOf(it) }, null, null, "due_at")
            .use { c ->
                while (c.moveToNext()) result.add(JSONObject().apply {
                    put("id", c.getString(0))
                    put("title", c.getString(1))
                    put("dueAt", c.getLong(2))
                    put("recordingId", c.getString(3) ?: JSONObject.NULL)
                    put("exact", c.getInt(4) != 0)
                    put("state", c.getString(5))
                    put("meetingAt", if (c.isNull(6)) JSONObject.NULL else c.getLong(6))
                })
            }
        return result
    }

    fun save(id: String, title: String, dueAt: Long, recordingId: String?, exact: Boolean, meetingAt: Long?) {
        val values = ContentValues().apply {
            put("id", id)
            put("title", title)
            put("due_at", dueAt)
            put("recording_id", recordingId)
            put("exact_requested", if (exact) 1 else 0)
            put("state", "pending")
            put("meeting_at", meetingAt)
        }
        check(writableDatabase.insertWithOnConflict("reminders", null, values, SQLiteDatabase.CONFLICT_REPLACE) != -1L)
    }

    fun transition(id: String, from: String, to: String): Boolean {
        val values = ContentValues().apply { put("state", to) }
        return writableDatabase.update("reminders", values, "id = ? AND state = ?", arrayOf(id, from)) == 1
    }
}

private object Alerts {
    fun available(ctx: Context): Boolean {
        val manager = ctx.getSystemService(NotificationManager::class.java)
        return manager.areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            (Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
    }

    fun exact(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 31 || ctx.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    private fun action(ctx: Context, id: String, action: String): PendingIntent =
        PendingIntent.getBroadcast(ctx, 0, Intent(ctx, ReminderReceiver::class.java).apply {
            this.action = action
            data = Uri.Builder().scheme("dot-reminder").authority("local").appendPath(id).build()
        }, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    fun schedule(ctx: Context, item: JSONObject): Boolean {
        val manager = ctx.getSystemService(AlarmManager::class.java)
        val id = item.getString("id")
        val pending = action(ctx, id, FIRE)
        val backup = action(ctx, id, BACKUP)
        val due = maxOf(item.getLong("dueAt"), System.currentTimeMillis())
        manager.cancel(backup)
        if (item.getBoolean("exact") && exact(ctx)) {
            // Android cancels exact alarms when access is revoked. Keep an inexact fallback.
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due + 60_000L, backup)
            try {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due, pending)
                return true
            } catch (_: SecurityException) {
                manager.cancel(backup)
            }
        }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due, pending)
        return false
    }

    fun clear(ctx: Context, id: String) {
        val manager = ctx.getSystemService(AlarmManager::class.java)
        manager.cancel(action(ctx, id, FIRE))
        manager.cancel(action(ctx, id, BACKUP))
        ctx.getSystemService(NotificationManager::class.java).cancel(id, 1)
    }

    fun show(ctx: Context, item: JSONObject): Boolean {
        val manager = ctx.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            val ch = NotificationChannel(CHANNEL, "DOT reminder alarms", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Alarms, pop-ups, and vibration for scheduled DOT reminders"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 700, 300, 700, 300, 700)
                setSound(alarmUri, attrs)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            manager.createNotificationChannel(ch)
        }
        if (!available(ctx)) return false
        val id = item.getString("id")
        val open = PendingIntent.getActivity(ctx, id.hashCode(), Intent(ctx, MainActivity::class.java).apply {
            data = Uri.Builder().scheme("dot-reminder").authority("open").appendPath(id).build()
            putExtra(MainActivity.EXTRA_OPEN_REMINDERS, true)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val publicVersion = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_record).setContentTitle("DOT reminder").build()
        val notification = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle("DOT Reminder")
            .setContentText(item.getString("title"))
            .setStyle(NotificationCompat.BigTextStyle().bigText(item.getString("title")))
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setSound(alarmUri)
            .setVibrate(longArrayOf(0, 700, 300, 700, 300, 700))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPublicVersion(publicVersion)
            .setAutoCancel(true)
            .addAction(0, "Snooze 10 min", action(ctx, id, SNOOZE))
            .addAction(0, "Done", action(ctx, id, DONE))
        try {
            val vib = if (Build.VERSION.SDK_INT >= 31) {
                ctx.getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vib != null && vib.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= 26) {
                    vib.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 600, 250, 600), -1))
                } else {
                    @Suppress("DEPRECATION")
                    vib.vibrate(longArrayOf(0, 600, 250, 600), -1)
                }
            }
        } catch (_: Throwable) {}
        return try {
            manager.notify(id, 1, notification.build())
            true
        } catch (_: SecurityException) {
            false
        }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        ReminderStore(ctx).use { store ->
            when (intent.action) {
                Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
                AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> {
                    store.rows().filter { it.getString("state") == "pending" }.forEach { Alerts.schedule(ctx, it) }
                }
                FIRE, BACKUP, SNOOZE, DONE -> {
                    val id = intent.data?.lastPathSegment ?: return
                    val item = store.rows(id).firstOrNull() ?: return
                    val state = item.getString("state")
                    when (intent.action) {
                        FIRE, BACKUP -> {
                            if (state != "pending") return
                            if (item.getLong("dueAt") > System.currentTimeMillis()) {
                                Alerts.schedule(ctx, item)
                                return
                            }
                            if (store.transition(id, "pending", "fired")) {
                                Alerts.clear(ctx, id)
                                if (!Alerts.show(ctx, item)) store.transition(id, "fired", "missed")
                            }
                        }
                        SNOOZE -> if (state == "fired") {
                            Alerts.clear(ctx, id)
                            val recording = if (item.isNull("recordingId")) null else item.getString("recordingId")
                            val meetingAt = if (item.isNull("meetingAt")) null else item.getLong("meetingAt")
                            store.save(id, item.getString("title"), System.currentTimeMillis() + 600_000, recording, item.getBoolean("exact"), meetingAt)
                            store.rows(id).firstOrNull()?.let { Alerts.schedule(ctx, it) }
                        }
                        DONE -> if (store.transition(id, "fired", "done")) Alerts.clear(ctx, id)
                    }
                }
            }
        }
    }
}

class ReminderModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    override fun getName() = "DotReminders"

    private fun run(promise: Promise, block: () -> Any?) {
        // Keep saves and receivers serialized on Android's main thread.
        UiThreadUtil.runOnUiThread {
            try { promise.resolve(block()) }
            catch (e: Exception) { promise.reject("REMINDER", e.message, e) }
        }
    }

    @ReactMethod fun list(promise: Promise) = run(promise) {
        ReminderStore(ctx).use { JSONArray(it.rows()).toString() }
    }

    @ReactMethod fun capabilities(promise: Promise) = run(promise) {
        JSONObject().put("notifications", Alerts.available(ctx)).put("exact", Alerts.exact(ctx)).toString()
    }

    @ReactMethod fun save(id: String?, title: String, time: Double, recordingId: String?, exact: Boolean, meeting: Double, promise: Promise) = run(promise) {
        val name = title.trim()
        require(name.isNotEmpty() && name.length <= 200) { "Enter a reminder title of up to 200 characters." }
        require(time.isFinite() && time.toLong() > System.currentTimeMillis()) { "Choose a future date and time." }
        val meetingAt = meeting.takeUnless { it == 0.0 }?.let {
            require(it.isFinite() && it.toLong() - time.toLong() in setOf(0L, 120_000L, 300_000L)) {
                "Choose an alert at the meeting start, 2 minutes before, or 5 minutes before."
            }
            it.toLong()
        }
        val key = id ?: UUID.randomUUID().toString()
        ReminderStore(ctx).use { store ->
            if (id != null) require(store.rows(id).firstOrNull()?.getString("state") != "done" && store.rows(id).isNotEmpty()) {
                "This reminder is no longer available."
            }
            store.save(key, name, time.toLong(), recordingId, exact, meetingAt)
            Alerts.clear(ctx, key)
            val precise = Alerts.schedule(ctx, store.rows(key).single())
            JSONObject().put("exact", precise).put("notifications", Alerts.available(ctx)).toString()
        }
    }

    @ReactMethod fun done(id: String, promise: Promise) = run(promise) {
        ReminderStore(ctx).use { store ->
            store.rows(id).firstOrNull()?.let { store.transition(id, it.getString("state"), "done") }
        }
        Alerts.clear(ctx, id)
        true
    }

    @ReactMethod fun openExactSettings(promise: Promise) = run(promise) {
        if (Build.VERSION.SDK_INT >= 31) ctx.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
            Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }

    @ReactMethod fun openNotificationSettings(promise: Promise) = run(promise) {
        val manager = ctx.getSystemService(NotificationManager::class.java)
        val intent = when {
            Build.VERSION.SDK_INT >= 26 && manager.areNotificationsEnabled() &&
                manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE ->
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                    .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
            Build.VERSION.SDK_INT >= 26 ->
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
        }
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }

    @ReactMethod fun consumeLaunch(promise: Promise) = run(promise) {
        val pending = MainActivity.pendingReminders
        MainActivity.pendingReminders = false
        pending
    }
}
