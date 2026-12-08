package com.realestatecallai.audio

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Runs the bundled Cactus CLI for tool selection. DOT executes the selected tool separately. */
class NeedleModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val executor = Executors.newSingleThreadExecutor()

    override fun getName() = "DotNeedle"

    @ReactMethod
    fun route(input: String, schema: String, instructions: String, promise: Promise) {
        executor.execute {
            try {
                val executable = File(context.applicationInfo.nativeLibraryDir, "libdot_needle.so")
                check(executable.canExecute()) { "Needle is unavailable on this device." }
                val directory = File(context.noBackupFilesDir, "needle3").apply { mkdirs() }
                val weights = File(directory, "needle3.cact")
                if (weights.length() != 35_335_380L) {
                    val temporary = File(directory, "needle3.partial")
                    context.assets.open("dot-needle/needle3.cact").use { source ->
                        temporary.outputStream().use { destination -> source.copyTo(destination) }
                    }
                    check(temporary.renameTo(weights)) { "Could not install Needle weights." }
                }
                val tools = File(directory, "tools.json").apply { writeText(schema) }
                val system = File(directory, "system.txt").apply { writeText(instructions) }
                val output = File.createTempFile("needle-", ".json", context.cacheDir)
                try {
                    val process = ProcessBuilder(executable.absolutePath, "--model", weights.absolutePath,
                        "--tools", tools.absolutePath, "--system", system.absolutePath, "--prompt", input.take(1000))
                        .directory(directory).redirectErrorStream(true).redirectOutput(output).start()
                    if (!process.waitFor(6, TimeUnit.SECONDS)) {
                        process.destroyForcibly()
                        error("Needle timed out.")
                    }
                    check(process.exitValue() == 0) { "Needle could not select a tool." }
                    val raw = output.readText()
                    val opening = raw.indexOf('{')
                    val closing = raw.lastIndexOf('}')
                    check(opening >= 0 && closing > opening) { "Needle returned no tool result." }
                    promise.resolve(raw.substring(opening, closing + 1))
                } finally {
                    output.delete()
                }
            } catch (error: Exception) {
                promise.reject("NEEDLE_UNAVAILABLE", error.message, error)
            }
        }
    }

    override fun invalidate() {
        executor.shutdownNow()
        super.invalidate()
    }
}
