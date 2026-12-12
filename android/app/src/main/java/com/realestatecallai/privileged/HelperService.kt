package com.realestatecallai.privileged

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat
import com.realestatecallai.MainActivity
import com.realestatecallai.R
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Keeps the helper alive: starts it, checks it, restarts it, and shows a Start button if it cannot. */
class HelperService : Service() {
    companion object {
        const val ACTION_START = "helper.START"   // the user pressed Start
        const val ACTION_AUTO = "helper.AUTO"     // after a restart or update
        const val ACTION_CODE = "helper.CODE"     // pairing code typed into the notification
        const val KEY_CODE = "code"
        private const val CHANNEL = "helper"
        private const val ID = 7300

        fun send(ctx: Context, action: String) = runCatching {
            ContextCompat.startForegroundService(ctx, Intent(ctx, HelperService::class.java).setAction(action))
        }.isSuccess

        fun stop(ctx: Context) { ctx.stopService(Intent(ctx, HelperService::class.java)) }
    }

    private val jobs = LinkedBlockingQueue<Intent>()
    private var thread: Thread? = null
    @Volatile private var alive = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Recorder status", NotificationManager.IMPORTANCE_LOW)
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else startForeground(ID, notification())
        jobs.offer(intent ?: Intent(ACTION_AUTO))
        if (!alive) {
            alive = true
            thread = Thread({ loop() }, "helper-watchdog").also { it.start() }
        }
        return START_STICKY
    }

    private fun loop() {
        var waitSec = 5L
        while (alive) {
            val job = try { jobs.poll(waitSec, TimeUnit.SECONDS) } catch (_: InterruptedException) { return }
            if (!alive) return
            if (job?.action == ACTION_START) HelperManager.setEnabled(this, true)
            if (!HelperManager.enabled(this)) { stopSelf(); return }
            val before = HelperManager.step
            val ready = runCatching {
                if (job?.action == ACTION_CODE) {
                    RemoteInput.getResultsFromIntent(job)?.getCharSequence(KEY_CODE)?.toString()?.filter { it.isDigit() }
                        ?.let { HelperManager.pairWithCode(this, it) }
                }
                val interactive = job?.action == ACTION_START
                when {
                    OwnBackend.ping(this) && before == HelperManager.Step.READY -> true
                    else -> HelperManager.start(this, interactive)
                }
            }.getOrElse { HelperManager.set(HelperManager.Step.FAILED, it.message ?: "Could not start"); false }
            waitSec = if (ready) 60 else 25
            notifyNow()
        }
    }

    private fun notifyNow() = runCatching { getSystemService(NotificationManager::class.java).notify(ID, notification()) }

    private fun action(title: String, action: String): Notification.Action {
        val pi = PendingIntent.getForegroundService(
            this, action.hashCode(), Intent(this, HelperService::class.java).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_stat_record), title, pi).build()
    }

    private fun notification(): Notification {
        val step = HelperManager.step
        val ready = step == HelperManager.Step.READY
        val b = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_record)
            .setContentTitle(if (ready) "Call recorder is ready" else "Call recorder is not running")
            .setContentText(HelperManager.message.ifBlank { "Starting…" })
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(
                PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            )
        if (!ready && step != HelperManager.Step.WORKING) b.addAction(action("Start", ACTION_START))
        if (step == HelperManager.Step.NEED_PAIR || step == HelperManager.Step.NEED_ACCESS) {
            val pi = PendingIntent.getForegroundService(
                this, 77, Intent(this, HelperService::class.java).setAction(ACTION_CODE),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            )
            b.addAction(
                Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_stat_record), "Enter pairing code", pi)
                    .addRemoteInput(RemoteInput.Builder(KEY_CODE).setLabel("6-digit code").build()).build()
            )
        }
        return b.build()
    }

    override fun onDestroy() {
        alive = false
        thread?.interrupt()
        super.onDestroy()
    }
}

/** Starts the recorder again after the phone restarts (once unlocked) or the app is updated. */
class HelperBootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (HelperManager.enabled(ctx)) HelperService.send(ctx, HelperService.ACTION_AUTO)
    }
}
