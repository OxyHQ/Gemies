package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import bloom.gemies.memorysettings.MemorySettings__island
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class MemorySettingsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun wrapsAtItsAvailableWidthAndKeepsBothControlsReachable() {
        val width = mutableStateOf(354.dp)
        val fontScale = mutableStateOf(1f)
        val data = JSONObject()
            .put("title", "Your memories in Nilo")
            .put("openLabel", "Open Nilo")
            .put("description", "Review the memories from your conversations in your personal Nilo workspace.")
            .put("recallLabel", "Recall memories")
            .put("recallDescription", "Use your saved memories to personalize conversations with Alia.")
            .put("enabled", true).put("updating", false).toString()
        val events = mutableListOf<Pair<String, String>>()
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale.value)) {
                Box(Modifier.width(width.value).testTag("panel")) {
                    MemorySettings__island(data) { name, payload -> events.add(name to payload) }
                }
            }
        }
        fun height() = compose.onNodeWithTag("panel").fetchSemanticsNode().boundsInRoot.height
        val wide = height()
        compose.runOnIdle { width.value = 218.dp }
        assertTrue(height() > wide)
        compose.onNodeWithText("Open Nilo").performTouchInput { click() }
        compose.onNodeWithContentDescription("Recall memories").performTouchInput { click() }
        compose.runOnIdle { width.value = 354.dp }
        assertEquals(wide, height(), 1f)
        compose.runOnIdle { fontScale.value = 1.6f }
        assertTrue(height() > wide)
        compose.runOnIdle {
            assertEquals(listOf("onOpen" to "null", "onToggle" to "false"), events)
        }
    }
}
