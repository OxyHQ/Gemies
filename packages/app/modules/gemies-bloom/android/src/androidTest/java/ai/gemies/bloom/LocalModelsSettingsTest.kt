package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.IslandRegistry

class LocalModelsSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun consentControlsAllDeviceDataAndTheProbe() {
        GemieSettingsPanels.register()
        val panel = IslandRegistry.islands.getValue("LocalModelsSettings")
        val events = mutableListOf<Pair<String, String>>()
        val model = JSONObject("""{
            "description":"Local runtime","consentLabel":"Use local models","consentHint":"Enable on this device",
            "endpointLabel":"Endpoint","endpointHint":"Runtime URL","nameLabel":"Name","nameHint":"Device name",
            "status":"Disconnected","testLabel":"Test connection","testing":false,
            "notices":[{"id":"origin","title":"Origin refused","detail":"Allow this origin"}],
            "modelsTitle":"Models","modelsHint":"Available on this device","models":[]
        }""")
        compose.setContent {
            var enabled by remember { mutableStateOf(false) }
            panel(model.put("enabled", enabled).toString()) { name, payload ->
                events.add(name to payload)
                if (name == "onConsent") enabled = payload.toBooleanStrict()
            }
        }
        val consent = compose.onNodeWithContentDescription("Use local models")
        val action = compose.onNodeWithText("Test connection")
        consent.assertIsOff()
        action.assertDoesNotExist()
        compose.onNodeWithText("Origin refused").assertDoesNotExist()
        consent.performClick().assertIsOn()
        compose.onNodeWithText("Allow this origin").assertExists()
        action.performClick()
        consent.performClick().assertIsOff()
        action.assertDoesNotExist()
        compose.runOnIdle {
            assertEquals(listOf("onConsent" to "true", "onTest" to "null", "onConsent" to "false"), events)
        }
    }
}
