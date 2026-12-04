package ai.gemies.bloom

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.UiAutomation
import android.content.Context
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandView

class WelcomeDeckAccessibilityTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @SdkSuppress(minSdkVersion = 34)
    @Suppress("DEPRECATION")
    fun hidesCollapsedActionsAndMovesAccessibilityFocusInsideTheRevealedCard() {
        val automation = InstrumentationRegistry.getInstrumentation().getUiAutomation(
            UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES,
        )
        val originalFlags = automation.serviceInfo.flags
        fun setFlags(flags: Int) {
            val info = automation.serviceInfo
            info.flags = flags
            automation.serviceInfo = info
        }
        val title = "The first card"
        val action = "Open the example"
        val props = JSONObject().put("part", "detail").put("title", title)
            .put("bodyText", "Example content").put("ornament", "").put("actionLabel", action)
        fun hasNode(text: String): Boolean {
            fun contains(node: AccessibilityNodeInfo): Boolean {
                if (node.isVisibleToUser && (node.text?.toString() == text || node.contentDescription?.toString() == text)) return true
                for (i in 0 until node.childCount) if (node.getChild(i)?.let(::contains) == true) return true
                return false
            }
            return automation.rootInActiveWindow?.let(::contains) == true
        }
        lateinit var host: BloomIslandView
        try {
            setFlags(originalFlags or AccessibilityServiceInfo.FLAG_REQUEST_TOUCH_EXPLORATION_MODE)
            val reader = compose.activity.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
            compose.waitUntil(timeoutMillis = 5000) { reader.isTouchExplorationEnabled }
            compose.runOnUiThread {
                val activity = compose.activity
                host = BloomIslandView(ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1))
                host.setIsland("WelcomeDeck")
                host.setProps(props.put("hidden", true).toString())
                activity.setContentView(host)
            }
            compose.waitForIdle()
            assertFalse(hasNode(action))
            compose.runOnUiThread { host.setProps(props.put("hidden", false).toString()) }
            compose.waitUntil(timeoutMillis = 5000) { hasNode(title) && hasNode(action) }
            compose.runOnUiThread { host.focusFirstAccessibleChild = true }
            compose.waitUntil(timeoutMillis = 5000) {
                val focused = automation.rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)
                focused?.text?.toString() == title || focused?.text?.toString() == action || focused?.contentDescription?.toString() == action
            }
            compose.runOnUiThread {
                host.focusFirstAccessibleChild = false
                host.setProps(props.put("hidden", true).toString())
            }
            compose.waitUntil(timeoutMillis = 5000) { !hasNode(action) }
            assertTrue(host.isShown)
        } finally {
            setFlags(originalFlags)
        }
    }
}
