package com.realestatecallai.recorder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager

/**
 * Listens for PHONE_STATE (and the legacy NEW_OUTGOING_CALL for the dialled number)
 * and tells [CallRecordingService] when a call starts and ends. Stateless between
 * broadcasts, so the last state is kept in SharedPreferences.
 */
class CallStateReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (!com.realestatecallai.privileged.HelperManager.enabled(ctx)) return
        val p = ctx.getSharedPreferences("call_state", Context.MODE_PRIVATE)
        @Suppress("DEPRECATION")
        when (intent.action) {
            Intent.ACTION_NEW_OUTGOING_CALL -> {
                intent.getStringExtra(Intent.EXTRA_PHONE_NUMBER)?.let {
                    p.edit().putString("outNumber", it).putLong("outAt", System.currentTimeMillis()).apply()
                }
            }
            TelephonyManager.ACTION_PHONE_STATE_CHANGED -> {
                val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
                val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
                if (!number.isNullOrBlank()) p.edit().putString("inNumber", number).apply()
                val last = p.getString("state", TelephonyManager.EXTRA_STATE_IDLE)
                if (state == last) return
                p.edit().putString("state", state).apply()

                when (state) {
                    TelephonyManager.EXTRA_STATE_RINGING -> {
                        p.edit().putString("inNumber", number).apply()
                        if (last == TelephonyManager.EXTRA_STATE_OFFHOOK) {
                            // A second call is ringing while already on a call (call waiting).
                            p.edit().putBoolean("inCallWaiting", true).apply()
                            CallRecordingService.callWaiting(ctx, number)
                        }
                    }
                    TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                        val wasWaiting = p.getBoolean("inCallWaiting", false)
                        val incoming = last == TelephonyManager.EXTRA_STATE_RINGING
                        val n = if (incoming) p.getString("inNumber", null)
                        else p.getString("outNumber", null)
                            ?.takeIf { System.currentTimeMillis() - p.getLong("outAt", 0) < 60_000 }
                        if (wasWaiting) {
                            p.edit().putBoolean("inCallWaiting", false).apply()
                            CallRecordingService.secondCallAnswered(ctx, n)
                        } else {
                            CallRecordingService.callStarted(ctx, if (incoming) "in" else "out", n)
                        }
                    }
                    TelephonyManager.EXTRA_STATE_IDLE -> {
                        if (last == TelephonyManager.EXTRA_STATE_OFFHOOK || p.getBoolean("inCallWaiting", false)) {
                            CallRecordingService.callEnded(ctx)
                        }
                        p.edit().remove("inNumber").remove("outNumber").putBoolean("inCallWaiting", false).apply()
                    }
                }
            }
        }
    }
}
