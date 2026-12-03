package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.click
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import bloom.gemies.chatattachments.ChatLocation
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ChatLocationTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun mapOwnsOneNamedActionAndFitsANarrowBubbleAtLargeType() {
        val place = mutableStateOf("Oxy office")
        val address = "Avinguda del Portal de l’Àngel, Barcelona"
        val opened = mutableListOf<String>()
        val held = mutableListOf<String>()
        ui.setContent {
            val label = "Location · ${place.value} · $address"
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 1.7f)) {
                Box(Modifier.width(185.dp)) {
                    ChatLocation(
                        place.value, address, label, 100.0, Color.Black, Color.Gray, Color.Blue,
                        map = { MapGrid(Color.White, Color.LightGray) },
                        onOpen = { opened.add(place.value) },
                        onHold = { held.add(place.value) },
                    )
                }
            }
        }
        fun open(title: String) {
            ui.onAllNodes(hasClickAction()).assertCountEquals(1)
            ui.onNodeWithTag("gemie-location-map").assertHasClickAction()
            ui.onNodeWithText(title).assertExists()
            ui.onNodeWithText(address).assertExists()
            ui.onNodeWithContentDescription("Location · $title · $address")
                .assertHasClickAction().assertWidthIsEqualTo(185.dp).assertHeightIsEqualTo(100.dp)
                .performTouchInput { click() }
        }
        ui.onNodeWithTag("gemie-location-map").performTouchInput { longClick() }
        ui.runOnIdle {
            assertEquals(listOf("Oxy office"), held)
            assertEquals(emptyList<String>(), opened)
        }
        open("Oxy office")
        ui.runOnIdle { place.value = "Sitges" }
        open("Sitges")
        ui.runOnIdle { assertEquals(listOf("Oxy office", "Sitges"), opened) }
    }
}
