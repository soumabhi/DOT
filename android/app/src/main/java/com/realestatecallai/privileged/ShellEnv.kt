package com.realestatecallai.privileged

import android.annotation.SuppressLint
import android.app.Application
import android.content.AttributionSource
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Looper
import android.os.Process
import androidx.annotation.RequiresApi

/**
 * Prepares a bare app_process (shell uid 2000) so framework audio APIs work:
 * an ActivityThread with a system Context, and an application identity of
 * com.android.shell so AppOps / AttributionSource checks match uid 2000.
 * The approach follows the well-known scrcpy server technique.
 */
@SuppressLint("PrivateApi", "DiscouragedPrivateApi")
object ShellEnv {
    const val SHELL_PACKAGE = "com.android.shell"

    private val atClass: Class<*> by lazy { Class.forName("android.app.ActivityThread") }

    private val activityThread: Any by lazy {
        val current = runCatching {
            atClass.getDeclaredMethod("currentActivityThread").invoke(null)
        }.getOrNull()
        current ?: createActivityThread()
    }

    @Volatile private var applied = false

    private fun createActivityThread(): Any {
        val at = atClass.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
        atClass.getDeclaredField("sCurrentActivityThread").apply { isAccessible = true }.set(null, at)
        atClass.getDeclaredField("mSystemThread").apply { isAccessible = true }.setBoolean(at, true)
        return at
    }

    fun systemContext(): Context? = runCatching {
        atClass.getDeclaredMethod("getSystemContext").invoke(activityThread) as Context
    }.getOrNull()

    @Synchronized
    fun apply() {
        if (applied) return
        if (Looper.getMainLooper() == null) runCatching { Looper.prepareMainLooper() }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) runCatching { fillConfigurationController() }
        runCatching { fillAppInfo() }
        runCatching { fillAppContext() }
        applied = true
    }

    private fun fillAppInfo() {
        val bindDataClass = Class.forName("android.app.ActivityThread\$AppBindData")
        val bindData = bindDataClass.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
        val info = ApplicationInfo().apply { packageName = SHELL_PACKAGE }
        bindDataClass.getDeclaredField("appInfo").apply { isAccessible = true }.set(bindData, info)
        atClass.getDeclaredField("mBoundApplication").apply { isAccessible = true }.set(activityThread, bindData)
    }

    private fun fillAppContext() {
        val app = Application()
        ContextWrapper::class.java.getDeclaredMethod("attachBaseContext", Context::class.java)
            .apply { isAccessible = true }
            .invoke(app, ShellContext.get())
        atClass.getDeclaredField("mInitialApplication").apply { isAccessible = true }.set(activityThread, app)
    }

    private fun fillConfigurationController() {
        val ccClass = Class.forName("android.app.ConfigurationController")
        val internal = Class.forName("android.app.ActivityThreadInternal")
        val cc = ccClass.getDeclaredConstructor(internal).apply { isAccessible = true }.newInstance(activityThread)
        atClass.getDeclaredField("mConfigurationController").apply { isAccessible = true }.set(activityThread, cc)
    }
}

/** Context that identifies as com.android.shell / uid 2000. */
class ShellContext private constructor(base: Context) : ContextWrapper(base) {
    companion object {
        @Volatile private var instance: ShellContext? = null

        fun get(): ShellContext = instance ?: synchronized(this) {
            instance ?: ShellContext(
                ShellEnv.systemContext() ?: throw IllegalStateException("System context unavailable")
            ).also { instance = it }
        }
    }

    override fun getPackageName(): String = ShellEnv.SHELL_PACKAGE
    override fun getOpPackageName(): String = ShellEnv.SHELL_PACKAGE
    override fun getApplicationContext(): Context = this

    @RequiresApi(Build.VERSION_CODES.S)
    override fun getAttributionSource(): AttributionSource =
        AttributionSource.Builder(Process.SHELL_UID).setPackageName(ShellEnv.SHELL_PACKAGE).build()

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    override fun getDeviceId(): Int = 0
}
