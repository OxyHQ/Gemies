package ai.gemies.bloom

import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandView
import so.oxy.bloom.islands.BloomIslandViewManager

class GroupWelcomeTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Suppress("DEPRECATION")
    fun preservesTheMeasuredPortraitChildWhenTheHeadingChanges() {
        val manager = BloomIslandViewManager()
        lateinit var host: BloomIslandView
        lateinit var portraits: View
        fun props(heading: String) = JSONObject()
            .put("heading", heading)
            .put("portraits", JSONObject().put("index", 0).put("width", 160).put("height", 112))
            .toString()

        compose.runOnUiThread {
            val activity = compose.activity
            activity.actionBar?.hide()
            val context = ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1)
            portraits = FrameLayout(activity).apply { contentDescription = "Selected: Mira, Pepe, Luna" }
            host = BloomIslandView(context)
            manager.setHostContentSlots(host, true)
            manager.addView(host, portraits, 0)
            host.setIsland("GroupWelcome")
            host.setProps(props("A few minds, one conversation"))
            activity.setContentView(host)
        }
        fun heading(text: String) = compose.onNode(
            hasText(text).and(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)),
        )
        heading("A few minds, one conversation").assertExists()
        compose.runOnIdle {
            assertSame(portraits, manager.getChildAt(host, 0))
            assertTrue(portraits.isShown)
            val density = host.resources.displayMetrics.density
            assertEquals(160f, portraits.width / density, 1f)
            assertEquals(112f, portraits.height / density, 1f)
            host.setProps(props("Varias mentes, una conversación"))
        }
        heading("Varias mentes, una conversación").assertExists()
        compose.runOnIdle { assertSame(portraits, manager.getChildAt(host, 0)) }
    }
}
