package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import bloom.gemies.aliacaption.AliaCaptionInk
import bloom.gemies.aliacaption.aliaPromptTravel
import bloom.gemies.alianativecontrol.AliaNativeControl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class AliaNativeControlTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun capsuleExposesOneNamedActionInsideTheHalo() {
        var activations = 0
        val disabled = mutableStateOf(false)
        ui.setContent {
            AliaNativeControl(
                "Ask Alia",
                "md",
                96.0,
                36.0,
                disabled.value,
                halo = { Box(Modifier.size(136.dp, 76.dp)) },
                light = {},
                caption = { AliaCaptionInk("Ask Alia", "md", false, true, Color.White) },
                onActivate = { activations++ },
            )
        }
        val button = ui.onNodeWithContentDescription("Ask Alia")
        ui.onAllNodes(hasClickAction()).assertCountEquals(1)
        button
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assertWidthIsEqualTo(96.dp)
            .assertHeightIsEqualTo(36.dp)
            .performClick()
        ui.runOnIdle {
            assertEquals(1, activations)
            disabled.value = true
        }
        button.assertIsNotEnabled().performTouchInput { click() }
        ui.runOnIdle { assertEquals(1, activations) }
    }

    @Test
    fun longSuggestionsReachTheLastWordInBothReadingDirections() {
        val forward = aliaPromptTravel(130.0, 310.0, 36.0, true, false)
        val reverse = aliaPromptTravel(130.0, 310.0, 36.0, true, true)
        assertEquals(forward.inset, forward.start, 0.001)
        assertEquals(forward.viewport - forward.inset, forward.end + 310.0, 0.001)
        assertEquals(forward.start, reverse.end, 0.001)
        assertEquals(forward.end, reverse.start, 0.001)
        assertTrue(forward.leadingHold > 0 && forward.trailingHold > 0)
    }
}
