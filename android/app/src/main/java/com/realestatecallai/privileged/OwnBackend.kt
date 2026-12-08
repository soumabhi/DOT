package com.realestatecallai.privileged

import android.content.Context
import android.os.ParcelFileDescriptor
import com.realestatecallai.privileged.HelperProtocol.text
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom

/** Talks to our own helper ([ShellMain]); no Shizuku involved. */
object OwnBackend : PrivilegedBackend {
    override val id = "own"
    @Volatile private var app: Context? = null

    fun init(ctx: Context) { app = ctx.applicationContext }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("own_helper", Context.MODE_PRIVATE)

    @Synchronized
    fun token(ctx: Context): String = prefs(ctx).getString("token", null) ?: run {
        val t = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
        prefs(ctx).edit().putString("token", t).commit()
        t
    }

    @Synchronized
    fun port(ctx: Context): Int = prefs(ctx).getInt("port", 0).takeIf { it > 0 } ?: run {
        val p = 20000 + SecureRandom().nextInt(30000)
        prefs(ctx).edit().putInt("port", p).commit()
        p
    }

    /** Command that starts the helper when run as the shell user. */
    fun launchCommand(ctx: Context): String {
        val apk = ctx.applicationInfo.sourceDir
        return "(echo ${token(ctx)} | CLASSPATH=$apk setsid app_process /system/bin --nice-name=callrec_helper " +
            "${ShellMain::class.java.name} ${port(ctx)} >/data/local/tmp/callrec_helper.log 2>&1 &); sleep 2; echo launched"
    }

    private fun open(ctx: Context): Triple<Socket, DataInputStream, DataOutputStream> {
        val s = Socket()
        try {
            s.connect(InetSocketAddress("127.0.0.1", port(ctx)), 1500)
            s.soTimeout = 5000
            s.tcpNoDelay = true
            val input = DataInputStream(s.getInputStream())
            val out = DataOutputStream(s.getOutputStream())
            val nonce = HelperProtocol.nonce()
            out.write(nonce)
            out.flush()
            val proof = ByteArray(32).also { input.readFully(it) }
            val theirs = ByteArray(32).also { input.readFully(it) }
            check(java.security.MessageDigest.isEqual(proof, HelperProtocol.mac(token(ctx), "server", nonce)))
            out.write(HelperProtocol.mac(token(ctx), "client", theirs))
            return Triple(s, input, out)
        } catch (t: Throwable) {
            s.close()
            throw t
        }
    }

    private fun <T> call(ctx: Context, timeoutMs: Int, send: (DataOutputStream) -> Unit, read: (DataInputStream) -> T): T {
        val (s, input, out) = open(ctx)
        return s.use {
            it.soTimeout = timeoutMs
            send(out)
            out.flush()
            read(input)
        }
    }

    fun ping(ctx: Context): Boolean = runCatching {
        call(ctx, 2500, { it.writeInt(HelperProtocol.PING) }) {
            it.readInt() == HelperProtocol.VERSION && it.readInt() in listOf(0, 2000)
        }
    }.getOrDefault(false)

    fun quit(ctx: Context) {
        runCatching { call(ctx, 2000, { it.writeInt(HelperProtocol.QUIT) }) { it.readInt() } }
    }

    override fun isPresent(context: Context) = true
    override fun isReady(): Boolean = app?.let { ping(it) } ?: false
    override fun connect(context: Context, timeoutMs: Long): IPrivilegedService? = if (ping(context)) Client(context) else null
    override fun disconnect() {}

    private class Client(private val ctx: Context) : IPrivilegedService.Stub() {
        private var mode = -1
        private var channels = 0
        private var socket: Socket? = null

        override fun startCapture(requestedMode: Int, sampleRate: Int): ParcelFileDescriptor? {
            val (s, input, out) = open(ctx)
            try {
                s.soTimeout = 8000
                out.writeInt(HelperProtocol.START)
                out.writeInt(requestedMode)
                out.writeInt(sampleRate)
                out.flush()
                if (input.readInt() != 1) { s.close(); return null }
                mode = input.readInt()
                channels = input.readInt()
                socket = s
                return ParcelFileDescriptor.fromSocket(s)
            } catch (t: Throwable) {
                s.close()
                throw t
            }
        }

        override fun stopCapture() {
            runCatching { call(ctx, 4000, { it.writeInt(HelperProtocol.STOP) }) { it.readInt() } }
            runCatching { socket?.shutdownInput() }
            runCatching { socket?.close() }
            socket = null
        }

        override fun activeMode() = mode
        override fun activeChannels() = channels
        override fun lastError(): String = call(ctx, 3000, { it.writeInt(HelperProtocol.ERROR) }) { it.text() }
        override fun probe(audioSource: Int, sampleRate: Int): Int = call(ctx, 5000, {
            it.writeInt(HelperProtocol.PROBE); it.writeInt(audioSource); it.writeInt(sampleRate)
        }) { it.readInt() }
        override fun uid() = call(ctx, 3000, { it.writeInt(HelperProtocol.PING) }) { it.readInt(); it.readInt() }
        override fun exec(command: String): String = call(ctx, 60_000, {
            it.writeInt(HelperProtocol.EXEC)
            val b = command.toByteArray()
            it.writeInt(b.size)
            it.write(b)
        }) { it.text() }
        override fun silencedChannels(): BooleanArray = call(ctx, 3000, { it.writeInt(HelperProtocol.SILENCED) }) { i ->
            BooleanArray(i.readInt().coerceIn(0, 8)) { i.readBoolean() }
        }
        override fun destroy() {}
    }
}
