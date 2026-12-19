package com.realestatecallai.recorder

import android.content.Context
import java.security.MessageDigest

/**
 * Allows the first [FREE_CALL_LIMIT] recorded phone calls to work seamlessly.
 * After that, phone call recording stays disabled until the hardcoded access code
 * is entered in Settings (verified via SHA-256). Deleting recordings does not reset the count.
 */
object AccessGate {
    private const val PREFS = "dot_access"
    private const val KEY_UNLOCKED = "unlocked"
    private const val KEY_COUNT = "call_count"
    private const val FREE_CALL_LIMIT = 5
    // SHA-256 of the hardcoded unlock code
    private const val CODE_SHA256 = "28add814d2cfceb4c7cb98000a06e3883f02a3715bc95ab110d4724b3469ea8c"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isUnlocked(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_UNLOCKED, false)

    fun recordedCount(ctx: Context): Int = prefs(ctx).getInt(KEY_COUNT, 0)

    fun canRecordCall(ctx: Context): Boolean = isUnlocked(ctx) || recordedCount(ctx) < FREE_CALL_LIMIT

    @Synchronized
    fun recordCompletedCall(ctx: Context) {
        val p = prefs(ctx)
        val next = p.getInt(KEY_COUNT, 0) + 1
        p.edit().putInt(KEY_COUNT, next).apply()
    }

    fun unlock(ctx: Context, rawCode: String): Boolean {
        val code = rawCode.trim()
        if (code.isEmpty()) return false
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(code.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
        if (!MessageDigest.isEqual(digest.toByteArray(), CODE_SHA256.toByteArray())) return false
        prefs(ctx).edit().putBoolean(KEY_UNLOCKED, true).commit()
        return true
    }
}
