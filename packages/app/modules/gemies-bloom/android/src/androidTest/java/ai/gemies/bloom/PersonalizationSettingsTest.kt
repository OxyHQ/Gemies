package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.IslandRegistry

class PersonalizationSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun aChoiceChangesOnlyItsOwnPreferenceThroughTheRegisteredHost() {
        GemieSettingsPanels.register()
        val panel = IslandRegistry.islands.getValue("PersonalizationSettings")
        val rows = JSONArray("""[
            {"id":"tone","title":"Tone","description":"Writing style","value":"former",
             "choices":[{"value":"relaxed","label":"Relaxed"},{"value":"formal","label":"Formal"}]},
            {"id":"length","title":"Length","description":"Answer length","value":"short",
             "choices":[{"value":"short","label":"Brief"},{"value":"long","label":"Detailed"}]}
        ]""")
        val changes = mutableListOf<Pair<String, String>>()
        val props = androidx.compose.runtime.mutableStateOf(JSONObject().put("rows", rows).toString())
        compose.setContent {
            panel(props.value) { name, payload ->
                assertEquals("onChange", name)
                val change = JSONObject(payload)
                val id = change.getString("id")
                val value = change.getString("value")
                val row = (0 until rows.length()).map(rows::getJSONObject).single { it.getString("id") == id }
                row.put("value", value)
                changes.add(id to value)
                props.value = JSONObject().put("rows", rows).toString()
            }
        }
        val tone = compose.onNodeWithContentDescription("Tone")
        val length = compose.onNodeWithContentDescription("Length")
        fun valueIs(value: String) = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, value)
        tone.assert(valueIs("former")).performClick()
        compose.onNodeWithText("Formal").performClick()
        tone.assert(valueIs("Formal"))
        length.assert(valueIs("Brief")).performClick()
        compose.onNodeWithText("Detailed").performClick()
        length.assert(valueIs("Detailed"))
        tone.assert(valueIs("Formal"))
        compose.runOnIdle { assertEquals(listOf("tone" to "formal", "length" to "long"), changes) }
    }
}
