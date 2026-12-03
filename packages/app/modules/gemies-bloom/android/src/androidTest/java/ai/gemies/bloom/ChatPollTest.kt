package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ChatPollTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun anOptionCanBeHeldVotedLockedAndRetractedWithoutReadingPrivateData() {
        val state = mutableStateOf(Ballot("When?", "Select one", "2 votes", "", false, false, listOf(
            PollChoice("today", "Today", 50, false), PollChoice("tomorrow", "A day with a longer name", 50, false))))
        val votes = mutableListOf<String?>()
        var holds = 0
        val paints = listOf("text", "textMuted", "rail", "accent", "onAccent", "wash").associateWith { 0xff112233L }
        ui.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 1.7f)) {
                Box(Modifier.width(185.dp)) {
                    ChatBallot(state.value, paints, { votes.add(it) }, { holds++ })
                }
            }
        }
        val option = ui.onNodeWithTag("gemie-poll-option-tomorrow")
        option.assertIsNotSelected().assertHasClickAction().performTouchInput { longClick() }
        ui.runOnIdle { assertEquals(1, holds); assertEquals(emptyList<String?>(), votes) }
        option.performTouchInput { click() }
        ui.runOnIdle {
            assertEquals(listOf("tomorrow"), votes)
            state.value = state.value.copy(busy = true)
        }
        option.assertIsNotEnabled().performTouchInput { click() }
        ui.runOnIdle {
            assertEquals(listOf("tomorrow"), votes)
            state.value = state.value.copy(busy = false, results = true, hint = "", footer = "3 votes",
                undo = "Remove my vote", options = listOf(PollChoice("today", "Today", 33, false),
                    PollChoice("tomorrow", "A day with a longer name", 67, true)))
        }
        option.assert(hasProgressBarRangeInfo(androidx.compose.ui.semantics.ProgressBarRangeInfo(67f, 0f..100f)))
            .assertHasNoClickAction()
        ui.onNodeWithText("3 votes").assertExists()
        ui.onNodeWithText("Select one").assertDoesNotExist()
        ui.onNodeWithTag("gemie-poll-action").performClick()
        ui.runOnIdle { assertEquals(listOf("tomorrow", null), votes) }
    }
}
