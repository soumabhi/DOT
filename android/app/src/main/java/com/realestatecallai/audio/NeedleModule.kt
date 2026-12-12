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

    @ReactMethod
    fun detectSpeechLanguage(path: String, promise: Promise) {
        executor.execute {
            try {
                promise.resolve(SpeechLanguageDetector(context).detect(File(path)))
            } catch (error: Exception) {
                promise.reject("LANGUAGE_DETECTION_FAILED", error.message, error)
            } catch (error: LinkageError) {
                promise.reject("LANGUAGE_DETECTION_UNAVAILABLE", error.message, error)
            }
        }
    }

    @ReactMethod
    fun transcribe(path: String, language: String, promise: Promise) {
        executor.execute {
            try {
                val executable = File(context.applicationInfo.nativeLibraryDir, "libdot_needle.so")
                val audio = File(path)
                check(audio.isFile) { "Recording audio is unavailable." }
                val odia = language == "or"
                val filename = if (odia) "shruti-odia.cact" else "shruti.cact"
                val size = if (odia) 29_742_249L else 29_546_527L
                val directory = File(context.noBackupFilesDir, "needle3").apply { mkdirs() }
                val weights = File(directory, filename)
                if (weights.length() != size) {
                    val temporary = File(directory, "$filename.partial")
                    try {
                        context.assets.open("dot-shruti/$filename").use { source ->
                            temporary.outputStream().use { destination -> source.copyTo(destination) }
                        }
                        check(temporary.length() == size && temporary.renameTo(weights)) {
                            "Could not install Shruti weights."
                        }
                    } finally {
                        temporary.delete()
                    }
                }
                val output = File.createTempFile("shruti-", ".json", context.cacheDir)
                try {
                    val args = mutableListOf(executable.absolutePath, "--model", weights.absolutePath,
                        "--audio", audio.absolutePath, "--threads", "2")
                    if (odia || language == "en") args.addAll(listOf("--audio-language", language))
                    val process = ProcessBuilder(args).directory(directory)
                        .redirectErrorStream(true).redirectOutput(output).start()
                    try {
                        val timeoutSeconds = (audio.length() / 16000L + 30).coerceIn(30, 7200)
                        check(process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) { "Shruti timed out." }
                        check(process.exitValue() == 0) { "Shruti could not read the recording." }
                        val raw = output.readLines().lastOrNull { it.trimStart().startsWith("{") }
                            ?: error("Shruti returned no result.")
                        promise.resolve(org.json.JSONObject(raw).getString("text"))
                    } finally {
                        if (process.isAlive) process.destroyForcibly()
                    }
                } finally {
                    output.delete()
                }
            } catch (error: Exception) {
                promise.reject("SHRUTI_FAILED", error.message, error)
            }
        }
    }

    override fun invalidate() {
        executor.shutdownNow()
        super.invalidate()
    }
}
