package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import bloom.gemies.skillimport.SkillImport__island
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class SkillImportTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun typingStaysInComposeAndOnlySubmittingEmitsTheRepository() {
        val pending = mutableStateOf(false)
        val events = mutableListOf<Pair<String, String>>()
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 1.5f)) {
                val props = JSONObject()
                    .put("subtitle", "Import skills from a public repository.")
                    .put("action", "Import")
                    .put("placeholder", "Repository or GitHub URL")
                    .put("importing", "Importing")
                    .put("pending", pending.value)
                SkillImport__island(props.toString()) { name, payload ->
                    events.add(name to (JSONTokener(payload).nextValue() as String))
                    pending.value = true
                }
            }
        }
        fun field() = compose.onNode(hasSetTextAction())
        fun action() = compose.onNodeWithText("Import")
        action().assertIsNotEnabled()
        field().performTextInput("  ")
        action().assertIsNotEnabled()
        field().performTextClearance()
        field().performTextInput("example/")
        field().performTextInput("demo")
        compose.runOnIdle { assertEquals(emptyList<Pair<String, String>>(), events) }
        action().assertIsEnabled().performTouchInput { click() }
        compose.onNodeWithText("Importing").assertExists()
        compose.onNodeWithText("example/demo").assertIsNotEnabled()
        action().assertIsNotEnabled().performTouchInput { click() }
        compose.runOnIdle {
            assertEquals(listOf("onImport" to "example/demo"), events)
            pending.value = false
        }
        field().assertTextContains("example/demo")
        action().assertIsEnabled()
    }
}
