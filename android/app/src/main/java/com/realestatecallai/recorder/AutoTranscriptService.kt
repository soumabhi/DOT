package com.realestatecallai.recorder

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class AutoTranscriptService : HeadlessJsTaskService() {
    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val recordingId = intent?.getStringExtra(RECORDING_ID) ?: return null
        val payload = Arguments.createMap().apply { putString("recordingId", recordingId) }
        return HeadlessJsTaskConfig("DotAutoTranscript", payload, 90 * 60 * 1000L, true)
    }

    companion object {
        const val RECORDING_ID = "recordingId"
    }
}
