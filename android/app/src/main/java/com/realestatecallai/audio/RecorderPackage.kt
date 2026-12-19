package com.realestatecallai.audio

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import com.realestatecallai.recorder.CallRecorderModule
import com.realestatecallai.reminders.ReminderModule

class RecorderPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(CallRecorderModule(reactContext), DeviceModule(reactContext), ReminderModule(reactContext), NeedleModule(reactContext), BodhanModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
