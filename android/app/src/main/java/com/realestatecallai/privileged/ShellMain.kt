package com.realestatecallai.privileged

import android.os.ParcelFileDescriptor
import android.os.Process
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.system.exitProcess

/** Wire format shared by the helper ([ShellMain]) and the app ([OwnBackend]). Loopback only. */
object HelperProtocol {
    const val VERSION = 1
    const val PING = 1
    const val EXEC = 2
    const val PROBE = 3
    const val START = 4
    const val STOP = 5
    const val ERROR = 6
    const val SILENCED = 7
    const val QUIT = 8

    fun mac(token: String, role: String, nonce: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(token.toByteArray(), "HmacSHA256"))
            update(role.toByteArray())
            doFinal(nonce)
        }

    fun nonce() = ByteArray(32).also { SecureRandom().nextBytes(it) }

    fun DataOutputStream.text(s: String) {
        val b = s.toByteArray()
        writeInt(b.size)
        write(b)
    }

    fun DataInputStream.text(max: Int = 1 shl 20): String {
        val n = readInt()
        require(n in 0..max)
        return String(ByteArray(n).also { readFully(it) })
    }
}

/**
 * Our own helper: started through ADB as the shell user, then independent of it.
 * Listens on 127.0.0.1 only. Both sides must prove they know the secret token, so other
 * apps on the phone can neither use the helper nor pretend to be it.
 */
object ShellMain {
    @JvmStatic
    fun main(args: Array<String>) {
        if (Process.myUid() != Process.SHELL_UID && Process.myUid() != 0) exitProcess(2)
        leaveAdbGroup()
        val port = args[0].toInt()
        val token = readLine()?.trim().orEmpty()
        if (token.length < 32) exitProcess(3)
        val server = PrivilegedServer()
        val listener = ServerSocket(port, 8, InetAddress.getByName("127.0.0.1"))
        while (true) {
            val s = listener.accept()
            Thread { runCatching { s.use { handle(it, token, server) } } }.start()
        }
    }

    /** Android ends everything in adbd's process group when debugging restarts; move out of it. */
    private fun leaveAdbGroup() {
        for (f in listOf("/acct/cgroup.procs", "/dev/cg2_bpf/cgroup.procs", "/sys/fs/cgroup/cgroup.procs")) {
            runCatching { File(f).takeIf { it.exists() }?.appendText(Process.myPid().toString()) }
        }
    }

    private fun handle(s: Socket, token: String, server: PrivilegedServer) = with(HelperProtocol) {
        s.soTimeout = 5000
        s.tcpNoDelay = true
        val input = DataInputStream(s.getInputStream())
        val out = DataOutputStream(s.getOutputStream())
        val clientNonce = ByteArray(32).also { input.readFully(it) }
        val mine = nonce()
        out.write(mac(token, "server", clientNonce))
        out.write(mine)
        out.flush()
        val proof = ByteArray(32).also { input.readFully(it) }
        if (!java.security.MessageDigest.isEqual(proof, mac(token, "client", mine))) return@with
        when (input.readInt()) {
            PING -> { out.writeInt(VERSION); out.writeInt(server.uid()) }
            EXEC -> { val cmd = input.text(); s.soTimeout = 0; out.text(server.exec(cmd)) }
            PROBE -> out.writeInt(server.probe(input.readInt(), input.readInt()))
            ERROR -> out.text(server.lastError())
            STOP -> { server.stopCapture(); out.writeInt(1) }
            SILENCED -> { val f = server.silencedChannels(); out.writeInt(f.size); f.forEach { out.writeBoolean(it) } }
            QUIT -> { out.writeInt(1); out.flush(); server.stopCapture(); exitProcess(0) }
            START -> {
                val fd = server.startCapture(input.readInt(), input.readInt())
                if (fd == null) {
                    out.writeInt(0)
                } else {
                    out.writeInt(1)
                    out.writeInt(server.activeMode())
                    out.writeInt(server.activeChannels())
                    out.flush()
                    s.soTimeout = 0
                    try {
                        ParcelFileDescriptor.AutoCloseInputStream(fd).use { pcm ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val n = pcm.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                            }
                        }
                    } finally {
                        // Stop only our own capture: if the app went away, nobody is listening.
                        if (s.isClosed || runCatching { out.flush() }.isFailure) server.stopCapture()
                    }
                }
            }
        }
        out.flush()
    }
}
