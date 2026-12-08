package com.realestatecallai.privileged

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.AdbPairingRequiredException
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.net.NetworkInterface
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.cert.Certificate
import java.security.cert.CertificateFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Date
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** This app's own identity for wireless debugging. Kept in private storage. */
private class AdbLink(ctx: Context) : AbsAdbConnectionManager() {
    private val key: PrivateKey
    private val cert: Certificate

    init {
        setApi(Build.VERSION.SDK_INT)
        setThrowOnUnauthorised(true)
        setTimeout(12, TimeUnit.SECONDS)
        val keyFile = File(ctx.filesDir, "adb.key")
        val certFile = File(ctx.filesDir, "adb.crt")
        if (!keyFile.exists() || !certFile.exists()) {
            val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
            val name = X500Name("CN=CallRecorder")
            val holder = JcaX509v3CertificateBuilder(
                name, BigInteger.valueOf(System.currentTimeMillis()), Date(System.currentTimeMillis() - 86_400_000L),
                Date(System.currentTimeMillis() + 20L * 365 * 86_400_000L), name, pair.public
            ).build(JcaContentSignerBuilder("SHA256withRSA").build(pair.private))
            certFile.writeBytes(JcaX509CertificateConverter().getCertificate(holder).encoded)
            keyFile.writeBytes(pair.private.encoded)
        }
        key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(keyFile.readBytes()))
        cert = CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(certFile.readBytes()))
    }

    override fun getPrivateKey() = key
    override fun getCertificate() = cert
    override fun getDeviceName() = "CallRecorder"
}

/** Starts our helper with no other app: turn on wireless debugging → pair once → launch. */
object HelperManager {
    enum class Step { OFF, WORKING, NEED_WIFI, NEED_ACCESS, NEED_PAIR, FAILED, READY, UNSUPPORTED }

    @Volatile var step = Step.OFF; private set
    @Volatile var message = ""; private set
    /** What the auto-click service should do right now. */
    @Volatile var autoTask = AutoTask.NONE
    @Volatile var pairOffer: Triple<String, Int, String>? = null // host, port, code read from the screen

    enum class AutoTask { NONE, DEVELOPER, DEBUGGING, PAIR }

    private const val TAG = "CallRecHelper"
    private var link: AdbLink? = null

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("own_helper", Context.MODE_PRIVATE)
    fun enabled(ctx: Context) = prefs(ctx).getBoolean("enabled", false)
    fun setEnabled(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("enabled", on).apply()
    private fun paired(ctx: Context) = prefs(ctx).getBoolean("paired", false)
    private fun setPaired(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean("paired", v).apply()
    fun hideDeveloper(ctx: Context) = prefs(ctx).getBoolean("hideDeveloper", true)
    fun setHideDeveloper(ctx: Context, on: Boolean) {
        prefs(ctx).edit().putBoolean("hideDeveloper", on).apply()
        if (on && OwnBackend.isReady()) hideDeveloperIfEnabled(ctx)
        else if (!on && canWriteSettings(ctx)) {
            put(ctx, "development_settings_enabled", 1)
            put(ctx, "adb_enabled", 1)
        }
    }

    fun set(s: Step, m: String) {
        if (s != step || m != message) Log.i(TAG, "$s $m")
        step = s
        message = m
    }

    fun canWriteSettings(ctx: Context) =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED

    fun global(ctx: Context, key: String) = Settings.Global.getInt(ctx.contentResolver, key, 0)
    private fun put(ctx: Context, key: String, v: Int) = runCatching { Settings.Global.putInt(ctx.contentResolver, key, v) }.getOrDefault(false)
    fun developerOn(ctx: Context) = global(ctx, "development_settings_enabled") == 1

    fun wifi(ctx: Context): Boolean {
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        return cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
    }

    fun open(ctx: Context, action: String) {
        runCatching { ctx.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) }
    }

    @Synchronized
    private fun link(ctx: Context) = link ?: AdbLink(ctx.applicationContext).also { link = it }

    /** [interactive]: the user pressed Start, so settings screens may be opened. Returns true when ready. */
    @Synchronized
    fun start(ctx: Context, interactive: Boolean): Boolean {
        val end = System.currentTimeMillis() + if (interactive) 240_000 else 45_000
        var opened: AutoTask? = null
        var openedAt = 0L
        var failures = 0
        try {
            while (System.currentTimeMillis() < end) {
                if (OwnBackend.ping(ctx)) {
                    finishSetup(ctx)
                    if (interactive && opened != null) runCatching {
                        ctx.startActivity(Intent(ctx, com.realestatecallai.MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                    return true
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    set(Step.UNSUPPORTED, "Needs Android 11 or newer")
                    return false
                }
                if (!wifi(ctx)) {
                    set(Step.NEED_WIFI, "Connect to Wi-Fi to start")
                    if (!interactive) return false
                    Thread.sleep(1500)
                    continue
                }
                val write = canWriteSettings(ctx)
                if (write) {
                    if (!developerOn(ctx)) put(ctx, "development_settings_enabled", 1)
                    if (global(ctx, "adb_enabled") != 1) put(ctx, "adb_enabled", 1)
                    if (global(ctx, "adb_wifi_enabled") != 1) { put(ctx, "adb_wifi_enabled", 1); Thread.sleep(2500) }
                }
                val task = when {
                    !developerOn(ctx) -> AutoTask.DEVELOPER
                    global(ctx, "adb_enabled") != 1 || global(ctx, "adb_wifi_enabled") != 1 -> AutoTask.DEBUGGING
                    !paired(ctx) -> AutoTask.PAIR
                    else -> AutoTask.NONE
                }
                if (task != AutoTask.NONE) {
                    if (!interactive) {
                        set(Step.NEED_PAIR, "Tap Start to finish setup")
                        return false
                    }
                    if (!AutoSetupService.running && (task != AutoTask.PAIR || pairOffer == null)) {
                        set(Step.NEED_ACCESS, "Turn on auto-click, or do the steps yourself")
                        return false
                    }
                    set(Step.WORKING, when (task) {
                        AutoTask.DEVELOPER -> "Turning on Developer options"
                        AutoTask.DEBUGGING -> "Turning on debugging"
                        else -> "Pairing with this phone"
                    })
                    autoTask = task
                    if (opened != task || System.currentTimeMillis() - openedAt > 45_000) {
                        opened = task
                        openedAt = System.currentTimeMillis()
                        open(ctx, if (task == AutoTask.DEVELOPER) Settings.ACTION_DEVICE_INFO_SETTINGS
                        else Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
                    }
                    pairOffer?.let { (host, port, code) ->
                        pairOffer = null
                        pair(ctx, host, port, code)
                    }
                    Thread.sleep(700)
                    continue
                }
                autoTask = AutoTask.NONE
                set(Step.WORKING, "Starting the recorder")
                if (launch(ctx)) continue
                if (++failures >= 3) break
                Thread.sleep(2000)
            }
            set(Step.FAILED, if (message.isBlank() || step == Step.WORKING) "Could not start. Tap Start again" else message)
            return false
        } finally {
            autoTask = AutoTask.NONE
        }
    }

    /** Pairs using a code the user typed into the notification; finds the port by itself. */
    fun pairWithCode(ctx: Context, code: String): Boolean {
        set(Step.WORKING, "Pairing with this phone")
        val found = discoverPairing(ctx) ?: run {
            set(Step.NEED_PAIR, "Keep the pairing code screen open and try again")
            return false
        }
        return pair(ctx, found.first, found.second, code)
    }

    private fun pair(ctx: Context, host: String, port: Int, code: String): Boolean {
        val ok = runCatching { link(ctx).pair(host, port, code) }
            .onFailure { Log.w(TAG, "pair: ${it.javaClass.simpleName} ${it.message}") }.getOrDefault(false)
        if (ok) setPaired(ctx, true) else set(Step.NEED_PAIR, "Pairing did not work. Trying again")
        return ok
    }

    private fun discoverPairing(ctx: Context): Pair<String, Int>? {
        val nsd = ctx.getSystemService(NsdManager::class.java)
        val done = CountDownLatch(1)
        var result: Pair<String, Int>? = null
        val mine = NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }.map { it.hostAddress }
        val listener = object : NsdManager.DiscoveryListener {
            override fun onServiceFound(info: NsdServiceInfo) {
                @Suppress("DEPRECATION")
                nsd.resolveService(info, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(i: NsdServiceInfo?, e: Int) {}
                    override fun onServiceResolved(i: NsdServiceInfo) {
                        val h = i.host?.hostAddress ?: return
                        if (h in mine) { result = h to i.port; done.countDown() } // only this phone
                    }
                })
            }
            override fun onStartDiscoveryFailed(t: String?, e: Int) { done.countDown() }
            override fun onStopDiscoveryFailed(t: String?, e: Int) {}
            override fun onDiscoveryStarted(t: String?) {}
            override fun onDiscoveryStopped(t: String?) {}
            override fun onServiceLost(i: NsdServiceInfo?) {}
        }
        runCatching { nsd.discoverServices("_adb-tls-pairing._tcp", NsdManager.PROTOCOL_DNS_SD, listener) }
        done.await(8, TimeUnit.SECONDS)
        runCatching { nsd.stopServiceDiscovery(listener) }
        return result
    }

    private fun launch(ctx: Context): Boolean {
        val l = link(ctx)
        return try {
            runCatching { l.disconnect() }
            if (!l.connectTls(ctx, 10_000)) {
                message = "Wireless debugging did not answer"
                Log.w(TAG, message)
                return false
            }
            // "exec:" has no terminal, so closing it does not hang up on the helper.
            l.openStream("exec:" + OwnBackend.launchCommand(ctx)).use { s ->
                val buf = ByteArray(1024)
                val n = runCatching { s.read(buf, 0, buf.size) }.getOrDefault(-1)
                Log.i(TAG, "launch reply: ${if (n > 0) String(buf, 0, n).trim() else "none"}")
            }
            val end = System.currentTimeMillis() + 10_000
            while (System.currentTimeMillis() < end) {
                if (OwnBackend.ping(ctx)) return true
                Thread.sleep(400)
            }
            message = "The recorder helper did not start"
            Log.w(TAG, message)
            false
        } catch (e: AdbPairingRequiredException) {
            setPaired(ctx, false)
            false
        } catch (t: Throwable) {
            Log.w(TAG, "launch: ${t.javaClass.simpleName} ${t.message}")
            message = "Could not connect: ${t.message ?: t.javaClass.simpleName}"
            false
        } finally {
            runCatching { l.disconnect() }
        }
    }

    private val permissions = buildList {
        @Suppress("DEPRECATION") add(Manifest.permission.PROCESS_OUTGOING_CALLS)
        add(Manifest.permission.WRITE_SECURE_SETTINGS) // lets the app restart itself after a reboot
    }

    /** Configure helper access. Android runtime permissions are handled by the user-facing prompt. */
    private fun finishSetup(ctx: Context) {
        val svc = OwnBackend.connect(ctx) ?: return
        val pkg = ctx.packageName
        val missing = permissions.filter { ContextCompat.checkSelfPermission(ctx, it) != PackageManager.PERMISSION_GRANTED }
        val commands = missing.map { "pm grant $pkg $it" } + listOf(
            "dumpsys deviceidle whitelist +$pkg",
            "appops set $pkg RUN_ANY_IN_BACKGROUND allow",
            "appops set $pkg RUN_IN_BACKGROUND allow",
        )
        runCatching { svc.exec(commands.joinToString("; ")) }
        closeWirelessDebugging(ctx)
        hideDeveloperIfEnabled(ctx)
        set(Step.READY, "Ready to record")
    }

    /** Wireless debugging is only needed to start. Turn it off again if the helper survives that. */
    private fun closeWirelessDebugging(ctx: Context) {
        if (!canWriteSettings(ctx) || global(ctx, "adb_wifi_enabled") != 1 || prefs(ctx).getBoolean("keepWireless", false)) return
        put(ctx, "adb_wifi_enabled", 0)
        Thread.sleep(3000)
        if (!OwnBackend.ping(ctx)) {
            prefs(ctx).edit().putBoolean("keepWireless", true).apply()
            put(ctx, "adb_wifi_enabled", 1)
            Thread.sleep(2500)
            launch(ctx)
        }
    }

    /** Hide Developer options & USB debugging after the helper starts so banking apps work normally. */
    private fun hideDeveloperIfEnabled(ctx: Context) {
        if (!hideDeveloper(ctx) || !canWriteSettings(ctx) || prefs(ctx).getBoolean("keepDeveloper", false)) return
        if (!developerOn(ctx) && global(ctx, "adb_enabled") != 1) return
        put(ctx, "adb_wifi_enabled", 0)
        put(ctx, "adb_enabled", 0)
        put(ctx, "development_settings_enabled", 0)
        Thread.sleep(2500)
        if (!OwnBackend.ping(ctx)) {
            prefs(ctx).edit().putBoolean("keepDeveloper", true).apply()
            put(ctx, "development_settings_enabled", 1)
            put(ctx, "adb_enabled", 1)
            put(ctx, "adb_wifi_enabled", 1)
            Thread.sleep(2500)
            launch(ctx)
        }
    }

    fun stop(ctx: Context) {
        setEnabled(ctx, false)
        OwnBackend.quit(ctx)
        set(Step.OFF, "Stopped")
    }

    /** Off also stops recording, because the helper needs debugging. */
    fun setDeveloper(ctx: Context, on: Boolean): Boolean {
        if (!canWriteSettings(ctx)) return false
        if (on) {
            put(ctx, "development_settings_enabled", 1)
            put(ctx, "adb_enabled", 1)
        } else {
            stop(ctx)
            put(ctx, "adb_wifi_enabled", 0)
            put(ctx, "adb_enabled", 0)
            put(ctx, "development_settings_enabled", 0)
        }
        return true
    }
}
