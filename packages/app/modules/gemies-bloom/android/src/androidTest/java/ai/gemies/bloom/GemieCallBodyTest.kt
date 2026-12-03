package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import bloom.gemies.gemiecallbody.GemieCallBody__island
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class GemieCallBodyTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun systemStateChangesAndUserActionsShareTheSameCall() {
        val props = mutableStateOf(JSONObject().apply {
            put("answered", false); put("reconnecting", false); put("duration", "")
            put("callingLabel", "Calling…"); put("reconnectingLabel", "Reconnecting")
            put("notice", ""); put("short", false); put("muted", false); put("outputMuted", false)
            put("audioCaption", "Audio"); put("audioLabel", "Mute audio"); put("endLabel", "End call")
            put("muteCaption", "Mute"); put("muteLabel", "Mute microphone")
        }.toString())
        fun update(block: JSONObject.() -> Unit) {
            props.value = JSONObject(props.value).apply(block).toString()
        }
        val events = mutableListOf<String>()
        compose.setContent {
            GemieCallBody__island(props.value) { name, _ -> events += name }
        }
        fun button(label: String) = compose.onNodeWithContentDescription(label)
        compose.onNodeWithText("Calling…").assertIsDisplayed()
        button("End call").assertIsEnabled()
        button("Mute audio").assertIsNotEnabled().performTouchInput { click() }
        button("Mute microphone").assertIsNotEnabled().performTouchInput { click() }
        compose.runOnIdle {
            assertEquals(emptyList<String>(), events)
            update { put("answered", true); put("duration", "00:03") }
        }
        compose.onNodeWithText("00:03").assertIsDisplayed()
        button("Mute microphone").performTouchInput { click() }
        button("Mute audio").performTouchInput { click() }
        compose.runOnIdle {
            assertEquals(listOf("onMute", "onOutput"), events)
            update {
                put("muted", true); put("muteLabel", "Unmute microphone")
                put("outputMuted", true); put("audioLabel", "Unmute audio")
                put("reconnecting", true); put("notice", "One minute left")
            }
        }
        button("Unmute microphone").assertIsOn()
        button("Unmute audio").assertIsOn()
        compose.onNodeWithText("Reconnecting").assertIsDisplayed()
        compose.onNodeWithTag("gemie-call-screen-notice").assert(
            SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite),
        )
        compose.runOnIdle { update { put("duration", "00:42"); put("reconnecting", false) } }
        compose.onNodeWithText("00:42").assertIsDisplayed()
        button("End call").performTouchInput { click() }
        compose.runOnIdle { assertEquals(listOf("onMute", "onOutput", "onEnd"), events) }
    }
}
