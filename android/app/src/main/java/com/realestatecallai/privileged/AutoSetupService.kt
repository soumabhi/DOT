package com.realestatecallai.privileged

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Presses the setup buttons for the user. It acts only while Start is running
 * ([HelperManager.autoTask]) and only inside the phone's Settings; otherwise it ignores everything.
 */
class AutoSetupService : AccessibilityService() {
    companion object { @Volatile var running = false; private set }

    private val handler = Handler(Looper.getMainLooper())
    private var lastTask = HelperManager.AutoTask.NONE
    private var scrolls = 0
    private var buildTaps = 0

    private val tick = object : Runnable {
        override fun run() {
            runCatching { step() }.onFailure { Log.w("CallRecAuto", it.message ?: "") }
            handler.postDelayed(this, 900)
        }
    }

    override fun onServiceConnected() {
        running = true
        handler.post(tick)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    override fun onDestroy() {
        running = false
        handler.removeCallbacks(tick)
        super.onDestroy()
    }

    private val code = Regex("^\\d{6}$")
    private val address = Regex("^(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{2,5})$")
    private val pairRow = Regex("pair device with pairing code|pairing code से|पेयरिंग कोड|जोड़ने वाले कोड", RegexOption.IGNORE_CASE)
    private val wirelessRow = Regex("^(wireless debugging|वायरलेस डीबगिंग|वायरलेस डिबगिंग)$", RegexOption.IGNORE_CASE)
    private val wirelessSwitch = Regex("^(use wireless debugging|वायरलेस डीबगिंग का इस्तेमाल करें)$", RegexOption.IGNORE_CASE)
    private val usbRow = Regex("^(usb debugging|usb डीबगिंग|यूएसबी डीबग करना)$", RegexOption.IGNORE_CASE)
    private val monitorRow = Regex("disable permission monitoring", RegexOption.IGNORE_CASE)
    private val buildRow = Regex("^(build number|version number|बिल्ड नंबर|वर्शन नंबर)$", RegexOption.IGNORE_CASE)
    private val versionRow = Regex("^(version|software info(rmation)?|android version)$", RegexOption.IGNORE_CASE)
    private val yes = Regex("^(ok|allow|turn on|enable|ठीक है|अनुमति दें)$", RegexOption.IGNORE_CASE)
    private val debugWords = Regex("debugging|developer|development|permission monitoring|डीबग|डेवलपर", RegexOption.IGNORE_CASE)

    private fun allNodes(n: AccessibilityNodeInfo?, out: MutableList<AccessibilityNodeInfo> = mutableListOf()): List<AccessibilityNodeInfo> {
        if (n == null || out.size > 1500) return out
        out.add(n)
        for (i in 0 until n.childCount) allNodes(n.getChild(i), out)
        return out
    }

    private fun label(n: AccessibilityNodeInfo) = (n.text ?: n.contentDescription)?.toString()?.trim().orEmpty()

    private fun click(n: AccessibilityNodeInfo): Boolean {
        var x: AccessibilityNodeInfo? = n
        repeat(6) {
            val c = x ?: return false
            if (c.isClickable && c.isEnabled) return c.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            x = c.parent
        }
        return false
    }

    /** Presses a control; uses a screen touch at its centre when it has no click action of its own. */
    private fun tap(n: AccessibilityNodeInfo) {
        if (click(n)) return
        val r = Rect()
        n.getBoundsInScreen(r)
        if (r.isEmpty) return
        val path = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 60)).build(), null, null)
    }

    /** The on/off state of the row containing [n], or null when it has no switch. */
    private fun checked(n: AccessibilityNodeInfo): Boolean? {
        var x: AccessibilityNodeInfo? = n
        repeat(4) {
            val c = x ?: return null
            val sw = allNodes(c).filter { it.isCheckable }
            if (sw.size == 1) return sw[0].isChecked
            if (sw.size > 1) return null
            x = c.parent
        }
        return null
    }

    private fun step() {
        val task = HelperManager.autoTask
        if (task != lastTask) { lastTask = task; scrolls = 0; buildTaps = 0 }
        if (task == HelperManager.AutoTask.NONE) return
        val root = rootInActiveWindow ?: return
        val pkg = root.packageName?.toString().orEmpty()
        val nodes = allNodes(root)
        val texts = nodes.map { label(it) }
        val settings = pkg.contains("settings") || pkg.startsWith("com.oplus") || pkg.startsWith("com.coloros")
        val systemDialog = pkg == "com.android.systemui" && texts.any { it.contains("wireless debugging", true) }
        if (!settings && !systemDialog) return

        // Pairing code on screen: hand it over and leave the dialog open until pairing ends.
        val c = texts.map { it.replace(" ", "") }.firstOrNull { code.matches(it) }
        val a = texts.firstNotNullOfOrNull { address.find(it) }
        if (task == HelperManager.AutoTask.PAIR && c != null && a != null) {
            HelperManager.pairOffer = Triple(a.groupValues[1], a.groupValues[2].toInt(), c)
            return
        }

        // Confirmation dialogs about debugging only.
        val button = nodes.firstOrNull { yes.matches(label(it)) && it.isClickable }
        if (button != null && texts.any { debugWords.containsMatchIn(it) } && nodes.none { it.isScrollable && it.childCount > 8 }) {
            nodes.firstOrNull { it.isCheckable && !it.isChecked && label(it).contains("always", true) }?.let { click(it) }
            click(button)
            return
        }
        if (!settings) return

        fun find(r: Regex) = nodes.firstOrNull { r.containsMatchIn(label(it)) }
        when (task) {
            HelperManager.AutoTask.DEVELOPER -> {
                val b = find(buildRow)
                if (b != null) { if (buildTaps++ < 12) repeat(3) { click(b) }; return }
                find(versionRow)?.let { if (click(it)) return }
            }
            HelperManager.AutoTask.DEBUGGING, HelperManager.AutoTask.PAIR -> {
                find(monitorRow)?.let { if (checked(it) == false) { click(it); return } }
                find(usbRow)?.let { if (checked(it) == false && HelperManager.global(this, "adb_enabled") != 1) { click(it); return } }
                find(pairRow)?.let { if (task == HelperManager.AutoTask.PAIR) { click(it); return } }
                find(wirelessSwitch)?.let { if (checked(it) == false) { click(it); return } }
                // The wireless debugging page itself: some phones label its switch only "On"/"Off".
                val switches = nodes.filter { it.isCheckable }
                if (find(wirelessRow) != null && find(usbRow) == null && find(pairRow) == null && switches.size == 1) {
                    if (!switches[0].isChecked) tap(switches[0])
                    return
                }
                if (find(pairRow) == null && find(wirelessSwitch) == null) find(wirelessRow)?.let { if (click(it)) return }
            }
            else -> return
        }
        // Not on screen: scroll down, and start from the top again after the end.
        val list = nodes.firstOrNull { it.isScrollable } ?: return
        val moved = if (scrolls < 40) list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) else false
        scrolls = if (moved) scrolls + 1 else 100
        if (!moved && scrolls >= 100) {
            if (!list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)) scrolls = 0
        }
    }
}
