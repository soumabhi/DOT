package com.realestatecallai.recorder

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CallLog
import android.provider.ContactsContract
import androidx.core.content.ContextCompat

/** Phone number / contact helpers. All lookups fail soft when permissions are missing. */
object CallInfo {
    data class LastCall(val number: String, val name: String?, val type: Int, val durationSec: Long, val date: Long)

    private fun has(ctx: Context, p: String) =
        ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

    fun normalize(n: String?): String = n.orEmpty().filter { it.isDigit() || it == '+' }

    /** Compares by the last 10 digits (Indian mobile numbers, with/without +91 / 0). */
    fun sameNumber(a: String?, b: String?): Boolean {
        val x = normalize(a).filter { it.isDigit() }.takeLast(10)
        val y = normalize(b).filter { it.isDigit() }.takeLast(10)
        return x.isNotEmpty() && x == y
    }

    fun contactName(ctx: Context, number: String?): String? {
        if (number.isNullOrBlank() || !has(ctx, Manifest.permission.READ_CONTACTS)) return null
        return runCatching {
            val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
            ctx.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
    }

    fun isContact(ctx: Context, number: String?): Boolean = contactName(ctx, number) != null

    /** Most recent call-log entry, optionally newer than [sinceMs]. */
    fun lastCall(ctx: Context, sinceMs: Long = 0): LastCall? {
        if (!has(ctx, Manifest.permission.READ_CALL_LOG)) return null
        return runCatching {
            ctx.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DURATION, CallLog.Calls.DATE),
                "${CallLog.Calls.DATE} >= ?",
                arrayOf((sinceMs - 120_000).coerceAtLeast(0).toString()),
                "${CallLog.Calls.DATE} DESC",
            )?.use { c ->
                if (!c.moveToFirst()) null
                else LastCall(c.getString(0) ?: "", c.getString(1), c.getInt(2), c.getLong(3), c.getLong(4))
            }
        }.getOrNull()
    }
}
