package com.realestatecallai.privileged

import android.content.Context

/** A way to obtain [IPrivilegedService] running as the shell user. */
interface PrivilegedBackend {
    val id: String
    fun isPresent(context: Context): Boolean
    /** Ready to connect without user interaction. */
    fun isReady(): Boolean
    /** Must not be called on the main thread. */
    fun connect(context: Context, timeoutMs: Long = 6000): IPrivilegedService?
    fun disconnect()
}

object Privileged {
    fun connect(context: Context): IPrivilegedService? {
        OwnBackend.init(context)
        return OwnBackend.connect(context)
    }

    fun activeBackendId(): String? = if (OwnBackend.isReady()) OwnBackend.id else null
}
