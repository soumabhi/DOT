package com.realestatecallai.recorder

import android.content.Context
import java.security.SecureRandom

/** Tracks the phone-call trial and hybrid offline-cached server entitlement. */
object AccessGate {
    private const val PREFS = "dot_access"
    private const val KEY_UNLOCKED = "unlocked"
    private const val KEY_COUNT = "call_count"
    private const val KEY_SERVER_UNLOCKED = "server_unlocked"
    private const val KEY_SERVER_EXPIRES_AT = "server_expires_at"
    private const val KEY_DEVICE_CODE = "device_code"
    private const val KEY_HW_ID = "hw_id"
    const val FREE_CALL_LIMIT = 5
    private const val CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private val rng = SecureRandom()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Synchronized
    fun getDeviceCode(ctx: Context): String {
        val p = prefs(ctx)
        val existing = p.getString(KEY_DEVICE_CODE, null)
        if (!existing.isNullOrBlank()) return existing
        val sb = StringBuilder("DOT-")
        repeat(4) { sb.append(CODE_CHARS[rng.nextInt(CODE_CHARS.length)]) }
        val code = sb.toString()
        p.edit().putString(KEY_DEVICE_CODE, code).apply()
        return code
    }

    @Synchronized
    fun getHwId(ctx: Context): String {
        val p = prefs(ctx)
        val existing = p.getString(KEY_HW_ID, null)
        if (!existing.isNullOrBlank()) return existing
        val sb = StringBuilder("HW-")
        sb.append(java.lang.Long.toString(System.currentTimeMillis(), 36))
        sb.append("-")
        repeat(8) { sb.append(CODE_CHARS[rng.nextInt(CODE_CHARS.length)]) }
        val hw = sb.toString()
        p.edit().putString(KEY_HW_ID, hw).apply()
        return hw
    }

    fun isServerUnlocked(ctx: Context): Boolean {
        val p = prefs(ctx)
        if (!p.getBoolean(KEY_SERVER_UNLOCKED, false)) return false
        val exp = p.getLong(KEY_SERVER_EXPIRES_AT, 0L)
        return exp <= 0L || System.currentTimeMillis() <= exp
    }

    fun serverExpiresAt(ctx: Context): Long = prefs(ctx).getLong(KEY_SERVER_EXPIRES_AT, 0L)

    @Synchronized
    fun setServerAccess(ctx: Context, unlocked: Boolean, expiresAtMs: Long) {
        prefs(ctx).edit()
            .putBoolean(KEY_SERVER_UNLOCKED, unlocked)
            .putLong(KEY_SERVER_EXPIRES_AT, expiresAtMs)
            .apply()
    }

    fun isUnlocked(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_UNLOCKED, false) || isServerUnlocked(ctx)

    fun recordedCount(ctx: Context): Int = prefs(ctx).getInt(KEY_COUNT, 0)

    fun remainingCalls(ctx: Context): Int = (FREE_CALL_LIMIT - recordedCount(ctx)).coerceAtLeast(0)
    fun canRecordCall(ctx: Context): Boolean = isUnlocked(ctx) || remainingCalls(ctx) > 0

    @Synchronized
    fun recordCompletedCall(ctx: Context) {
        val p = prefs(ctx)
        val next = p.getInt(KEY_COUNT, 0) + 1
        p.edit().putInt(KEY_COUNT, next).apply()
    }
}
