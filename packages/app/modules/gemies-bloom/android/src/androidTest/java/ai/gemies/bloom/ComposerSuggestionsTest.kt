package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import bloom.gemies.composersuggestions.ComposerSuggestions__island
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ComposerSuggestionsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun tappingReorderedRowsEmitsTheirOriginalIds() {
        val choices = (1..6).map { index ->
            JSONObject()
                .put("id", "choice-$index")
                .put("before", "Find ")
                .put("match", "Gemies")
                .put("after", " $index")
                .put("selected", index == 1)
        }
        fun props(ordered: List<JSONObject>) = JSONObject().put("rows", JSONArray(ordered)).toString()
        val data = mutableStateOf(props(choices))
        val events = mutableListOf<Pair<String, String>>()
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 1.15f)) {
                ComposerSuggestions__island(data.value) { name, payload -> events.add(name to payload) }
            }
        }
        compose.onAllNodes(hasClickAction()).assertCountEquals(6)
        fun tap(label: String) = compose.onNodeWithText(label).assertHasClickAction()
            .performTouchInput { click() }
        tap("Find Gemies 1")
        tap("Find Gemies 6")
        compose.runOnIdle { data.value = props(choices.reversed()) }
        tap("Find Gemies 6")
        tap("Find Gemies 1")

        compose.runOnIdle {
            assertEquals(listOf("choice-1", "choice-6", "choice-6", "choice-1").map {
                "onPick" to JSONObject.quote(it)
            }, events)
        }
    }
}
