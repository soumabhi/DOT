package com.realestatecallai.recorder

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Persistent list of recordings (JSON index next to the audio files). */
object RecordingRepository {
    private var cache: MutableList<JSONObject>? = null
    private val listeners = mutableSetOf<() -> Unit>()

    fun dir(ctx: Context): File = File(ctx.filesDir, "recordings").apply { mkdirs() }
    private fun indexFile(ctx: Context) = File(dir(ctx), "index.json")

    fun addListener(l: () -> Unit) = synchronized(listeners) { listeners.add(l) }
    fun removeListener(l: () -> Unit) = synchronized(listeners) { listeners.remove(l) }
    private fun notifyChanged() = synchronized(listeners) { listeners.toList() }.forEach { runCatching { it() } }

    @Synchronized
    private fun items(ctx: Context): MutableList<JSONObject> {
        cache?.let { return it }
        val f = indexFile(ctx)
        val list = mutableListOf<JSONObject>()
        if (f.exists()) runCatching {
            val arr = JSONArray(f.readText())
            for (i in 0 until arr.length()) list.add(arr.getJSONObject(i))
        }
        cache = list
        return list
    }

    @Synchronized
    private fun persist(ctx: Context) {
        val arr = JSONArray()
        items(ctx).forEach { arr.put(it) }
        val f = indexFile(ctx)
        val tmp = File(f.parentFile, "index.json.tmp")
        tmp.writeText(arr.toString())
        tmp.renameTo(f)
    }

    @Synchronized
    fun list(ctx: Context): JSONArray {
        // Drop entries whose file disappeared.
        val list = items(ctx)
        val before = list.size
        list.removeAll { !File(it.optString("path")).exists() }
        if (list.size != before) persist(ctx)
        val arr = JSONArray()
        list.sortedByDescending { it.optLong("startedAt") }.forEach { arr.put(it) }
        return arr
    }

    @Synchronized
    fun get(ctx: Context, id: String): JSONObject? = items(ctx).firstOrNull { it.optString("id") == id }

    fun add(ctx: Context, entry: JSONObject) {
        synchronized(this) {
            items(ctx).add(entry)
            persist(ctx)
        }
        notifyChanged()
    }

    /** Merges allowed user-editable fields from the recording metadata. */
    fun update(ctx: Context, id: String, patch: JSONObject): JSONObject? {
        val result = synchronized(this) {
            val e = items(ctx).firstOrNull { it.optString("id") == id } ?: return null
            for (k in listOf("starred", "note", "displayName", "exportedUri", "contactName", "bookmarks", "tags")) {
                if (patch.has(k)) e.put(k, patch.get(k))
            }
            persist(ctx)
            e
        }
        notifyChanged()
        return result
    }

    fun delete(ctx: Context, ids: Collection<String>): Int {
        var n = 0
        synchronized(this) {
            val list = items(ctx)
            val it = list.iterator()
            while (it.hasNext()) {
                val e = it.next()
                if (e.optString("id") in ids) {
                    File(e.optString("path")).delete()
                    File(e.optString("path") + ".peaks").delete()
                    it.remove()
                    n++
                }
            }
            persist(ctx)
        }
        notifyChanged()
        return n
    }

    /** Removes recordings older than [days] that are not starred. */
    fun purgeOld(ctx: Context, days: Int): Int {
        if (days <= 0) return 0
        val cutoff = System.currentTimeMillis() - days * 86_400_000L
        val ids = synchronized(this) {
            items(ctx).filter { it.optLong("startedAt") < cutoff && !it.optBoolean("starred") }
                .map { it.optString("id") }
        }
        return if (ids.isEmpty()) 0 else delete(ctx, ids)
    }

    fun totalBytes(ctx: Context): Long = synchronized(this) {
        items(ctx).sumOf { File(it.optString("path")).length() }
    }
}

/** Queue of post-call pop-ups (transcript prompt or call-waiting keep/delete picker). */
object PendingPrompts {
    private const val PREFS = "pending_prompts"
    private const val KEY = "items"
    private val listeners = mutableSetOf<() -> Unit>()

    fun addListener(l: () -> Unit) = synchronized(listeners) { listeners.add(l) }
    fun removeListener(l: () -> Unit) = synchronized(listeners) { listeners.remove(l) }
    private fun notifyChanged() = synchronized(listeners) { listeners.toList() }.forEach { runCatching { it() } }

    @Synchronized
    fun list(ctx: Context): JSONArray {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return JSONArray()
        return runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
    }

    @Synchronized
    private fun save(ctx: Context, arr: JSONArray) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, arr.toString()).commit()
    }

    fun addTranscript(ctx: Context, recordingId: String, auto: Boolean) {
        synchronized(this) {
            val arr = list(ctx)
            arr.put(JSONObject().apply {
                put("id", java.util.UUID.randomUUID().toString())
                put("kind", "transcript")
                put("recordingId", recordingId)
                put("auto", auto)
                put("at", System.currentTimeMillis())
            })
            save(ctx, arr)
        }
        notifyChanged()
    }

    fun addCallWaiting(ctx: Context, recordingIds: List<String>) {
        if (recordingIds.size < 2) return
        synchronized(this) {
            val arr = list(ctx)
            arr.put(JSONObject().apply {
                put("id", java.util.UUID.randomUUID().toString())
                put("kind", "call_waiting")
                put("recordingIds", JSONArray(recordingIds))
                put("at", System.currentTimeMillis())
            })
            save(ctx, arr)
        }
        notifyChanged()
    }

    fun remove(ctx: Context, promptId: String) {
        synchronized(this) {
            val arr = list(ctx)
            val next = JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                if (o.optString("id") != promptId) next.put(o)
            }
            save(ctx, next)
        }
        notifyChanged()
    }
}
