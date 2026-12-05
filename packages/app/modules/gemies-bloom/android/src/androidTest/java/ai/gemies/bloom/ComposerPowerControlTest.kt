package ai.gemies.bloom

import android.accessibilityservice.AccessibilityServiceInfo
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.EditText
import android.widget.LinearLayout
import androidx.activity.ComponentDialog
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.platform.app.InstrumentationRegistry
import bloom.gemies.composerpowercontrol.ComposerPowerControl__island
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import so.oxy.bloom.islands.BloomIslandView
import so.oxy.bloom.islands.IslandRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ComposerPowerControlTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val events = mutableListOf<Pair<String, String>>()

    private fun model(selected: Int) =
        """{"labels":["Auto","Medium","High","Extra High","Pro","Ultra"],"selected":$selected,"title":"Thinking"}"""

    private fun slider(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null) return null
        if (node.className == "android.widget.SeekBar" && node.contentDescription == "Thinking") return node
        for (index in 0 until node.childCount) slider(node.getChild(index))?.let { return it }
        return null
    }

    @Test fun openingTheIslandPreservesTheImeOfASeparateAndroidEditor() {
        val activity = ui.activity
        val editor = EditText(activity)
        val slot = ComposeView(activity)
        val automation = instrumentation.uiAutomation
        fun imeVisible() = activity.window.decorView.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true
        val service = automation.serviceInfo
        service.flags = service.flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        automation.serviceInfo = service

        ui.runOnUiThread {
            activity.setContentView(LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                addView(editor)
                addView(slot)
            })
            editor.setText("Draft")
            editor.setSelection(2)
            slot.setContent {
                ComposerPowerControl__island(model(0)) { name, payload -> events.add(name to payload) }
            }
            editor.requestFocus()
            editor.post {
                activity.getSystemService(InputMethodManager::class.java)
                    .showSoftInput(editor, InputMethodManager.SHOW_IMPLICIT)
            }
        }
        ui.waitUntil(5_000) { imeVisible() && editor.hasFocus() }
        automation.waitForIdle(400, 4_000)
        ui.onNodeWithContentDescription("Thinking Auto").performTouchInput { click() }
        ui.waitUntil(5_000) { automation.windows.any { slider(it.root) != null } }
        automation.waitForIdle(400, 4_000)
        assertTrue("Gboard stays visible while the panel is open", imeVisible())
        assertTrue(editor.hasFocus())
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        ui.waitUntil(5_000) { automation.windows.none { slider(it.root) != null } }
        assertTrue("Back preserves Gboard", imeVisible())
        assertTrue(editor.hasFocus())
        assertEquals("Draft", editor.text.toString())
        assertEquals(2, editor.selectionStart)
        assertEquals(2, editor.selectionEnd)
        assertTrue(events.isEmpty())
    }

    @Test
    @Suppress("DEPRECATION")
    fun fabricCanMeasureTheIslandAfterDetachAndBeforeItIsAttachedAgain() {
        val activity = ui.activity
        lateinit var host: BloomIslandView
        lateinit var presentation: ComponentDialog
        lateinit var container: FrameLayout
        fun exact(size: Int) = View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY)
        ui.runOnUiThread {
            IslandRegistry.register("DetachedComposerTest") { props, emit ->
                ComposerPowerControl__island(props, emit)
            }
            host = BloomIslandView(ThemedReactContext(BridgeReactContext(activity), activity, "test", 1))
            host.setIsland("DetachedComposerTest")
            host.setProps(model(0))
            host.measure(exact(320), exact(120))
            container = FrameLayout(activity)
            container.addView(host, FrameLayout.LayoutParams(320, 120))
            presentation = ComponentDialog(activity).apply {
                setContentView(container)
                show()
            }
        }
        ui.onNodeWithContentDescription("Thinking Auto").assertExists()
        ui.runOnUiThread { presentation.dismiss() }
        instrumentation.waitForIdleSync()
        ui.runOnUiThread {
            container.removeView(host)
            val child = host.getChildAt(0) as ComposeView
            val previousChildWidth = child.measuredWidth
            assertTrue(previousChildWidth > 0 && previousChildWidth != 328)
            host.measure(exact(328), exact(128))
            // Fabric gets its new Yoga box immediately. Only an attached window can
            // provide a recomposer for the child, so its own measure must wait.
            assertEquals(previousChildWidth, child.measuredWidth)
            assertEquals(328, host.measuredWidth)
            assertEquals(128, host.measuredHeight)
            host.layout(0, 0, 328, 128)
            activity.setContentView(FrameLayout(activity).apply {
                addView(host, FrameLayout.LayoutParams(328, 128))
            })
        }
        ui.onNodeWithContentDescription("Thinking Auto").performTouchInput { click() }
        val automation = instrumentation.uiAutomation
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow) != null }
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow) == null }
        ui.onNodeWithContentDescription("Thinking Auto").assertExists()
    }

    @Test fun userCanPreviewThenCommitOneOfSixModesThroughTheRegisteredIsland() {
        val cursor = mutableIntStateOf(0)
        val automation = instrumentation.uiAutomation
        ui.setContent {
            ComposerPowerControl__island(model(cursor.intValue)) { name, payload ->
                events.add(name to payload)
                cursor.intValue = payload.toInt()
            }
        }
        ui.onNodeWithContentDescription("Thinking Auto").performClick()
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow) != null }
        val track = requireNotNull(slider(automation.rootInActiveWindow))
        assertEquals(5f, track.rangeInfo.max, 0f)
        val value = Bundle().apply { putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, 2f) }
        assertTrue(track.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_PROGRESS.id, value))
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow)?.stateDescription == "High" }
        ui.runOnIdle { assertTrue(events.isEmpty()) }
        assertTrue(requireNotNull(slider(automation.rootInActiveWindow)).performAction(AccessibilityNodeInfo.ACTION_CLICK))
        ui.waitUntil(5_000) { events.isNotEmpty() }
        ui.runOnIdle { assertEquals(listOf("onSelect" to "2"), events) }
        ui.onNodeWithContentDescription("Thinking Auto").assertDoesNotExist()
        ui.onNodeWithContentDescription("Thinking High").assertExists()
    }

    @Test fun theCompactControlOfTheFoldedPillOpensTheSameSelectorAndCommitsTheSameWay() {
        val cursor = mutableIntStateOf(0)
        val automation = instrumentation.uiAutomation
        ui.setContent {
            ComposerPowerControl__island(model(cursor.intValue).replace("}", ",\"compact\":true}")) { name, payload ->
                events.add(name to payload)
                cursor.intValue = payload.toInt()
            }
        }
        // Folded, the control is its sparkle alone: the same name as the full control, so the same button to find.
        ui.onNodeWithContentDescription("Thinking Auto").assertExists()
        ui.onNodeWithContentDescription("Thinking Auto").performClick()
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow) != null }
        val track = requireNotNull(slider(automation.rootInActiveWindow))
        assertEquals(5f, track.rangeInfo.max, 0f)
        val value = Bundle().apply { putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, 3f) }
        assertTrue(track.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_PROGRESS.id, value))
        ui.waitUntil(5_000) { slider(automation.rootInActiveWindow)?.stateDescription == "Extra High" }
        assertTrue(requireNotNull(slider(automation.rootInActiveWindow)).performAction(AccessibilityNodeInfo.ACTION_CLICK))
        ui.waitUntil(5_000) { events.isNotEmpty() }
        ui.runOnIdle { assertEquals(listOf("onSelect" to "3"), events) }
        ui.onNodeWithContentDescription("Thinking Extra High").assertExists()
    }
}
