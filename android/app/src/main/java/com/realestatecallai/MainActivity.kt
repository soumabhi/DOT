package com.realestatecallai

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  companion object {
    const val EXTRA_OPEN_REMINDERS = "openReminders"
    @Volatile var pendingReminders = false
    const val EXTRA_OPEN_RECORDING = "openRecording"

    /** Recording to open, set when the app is launched from a "Saved" notification. */
    @Volatile var pendingRecordingId: String? = null
  }

  override fun getMainComponentName(): String = "RealEstateCallAI"

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent?.getStringExtra(EXTRA_OPEN_RECORDING)?.let { pendingRecordingId = it }
    if (intent?.getBooleanExtra(EXTRA_OPEN_REMINDERS, false) == true) pendingReminders = true
  }

  override fun onNewIntent(intent: Intent) {
    intent.getStringExtra(EXTRA_OPEN_RECORDING)?.let { pendingRecordingId = it }
    if (intent.getBooleanExtra(EXTRA_OPEN_REMINDERS, false)) pendingReminders = true
    super.onNewIntent(intent)
  }

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
