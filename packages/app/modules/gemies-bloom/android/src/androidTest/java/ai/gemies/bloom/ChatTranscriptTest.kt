package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandView

class ChatTranscriptTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Suppress("DEPRECATION")
    fun centersOneReadableStampAndPreservesTheFormattedLocaleOnUpdate() {
        lateinit var island: BloomIslandView
        fun setDate(label: String) = island.setProps(JSONObject().put("label", label).toString())
        compose.runOnUiThread {
            val activity = compose.activity
            val context = ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1)
            island = BloomIslandView(context)
            island.setIsland("ChatTranscript")
            setDate("Today 4:01 AM")
            activity.setContentView(island)
        }
        fun check(label: String) {
            compose.onAllNodesWithText(label).assertCountEquals(1)
            val rect = compose.onNodeWithText(label).fetchSemanticsNode().boundsInRoot
            compose.runOnIdle {
                assertTrue(rect.width > 0f && rect.width < island.width)
                assertEquals(island.width / 2f, rect.center.x, 1.5f)
            }
        }
        check("Today 4:01 AM")
        compose.runOnUiThread { setDate("Ayer, 16:01") }
        compose.onAllNodesWithText("Today 4:01 AM").assertCountEquals(0)
        check("Ayer, 16:01")
    }
}
