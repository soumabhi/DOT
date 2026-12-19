package com.realestatecallai.audio

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.Executors

class BodhanModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    private val exec = Executors.newSingleThreadExecutor()

    override fun getName(): String = "BodhanOnnx"

    @ReactMethod
    fun isReady(promise: Promise) {
        exec.execute {
            try {
                promise.resolve(BodhanOnnxEngine.isReady(ctx))
            } catch (e: Throwable) {
                promise.reject("BODHAN_READY", e)
            }
        }
    }

    @ReactMethod
    fun modelDir(promise: Promise) {
        try {
            promise.resolve(BodhanOnnxEngine.modelDir(ctx).absolutePath)
        } catch (e: Throwable) {
            promise.reject("BODHAN_DIR", e)
        }
    }

    @ReactMethod
    fun transcribeChunk(wavPath: String, lang: String, mode: String, promise: Promise) {
        exec.execute {
            try {
                val text = BodhanOnnxEngine.transcribeChunk(ctx, wavPath, lang, mode)
                promise.resolve(text)
            } catch (e: Throwable) {
                promise.reject("BODHAN_STT", e.message ?: "On-phone transcription failed", e)
            }
        }
    }

    @ReactMethod
    fun clearOldModels(promise: Promise) {
        exec.execute {
            try {
                val freedBytes = BodhanOnnxEngine.clearOldModels(ctx)
                promise.resolve(freedBytes.toDouble())
            } catch (e: Throwable) {
                promise.reject("BODHAN_CLEAR", e)
            }
        }
    }

    @ReactMethod
    fun downloadModel(promise: Promise) {
        exec.execute {
            try {
                BodhanOnnxEngine.downloadModel(ctx) { pct, label ->
                    val map = Arguments.createMap().apply {
                        putInt("percent", pct)
                        putString("label", label)
                    }
                    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("bodhanDownloadProgress", map)
                }
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("BODHAN_DOWNLOAD", e.message ?: "Model download failed", e)
            }
        }
    }

    @ReactMethod fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {}
    @ReactMethod fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Int) {}
}
