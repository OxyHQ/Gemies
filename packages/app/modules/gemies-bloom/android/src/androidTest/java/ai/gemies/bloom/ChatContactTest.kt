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

class ChatContactTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun narrowScaledContactRetainsBothActionsAndNeverFollowsAHold() {
        val actions = mutableListOf<String>()
        val first = ContactCardData("Marina Sol", "MS", "marina@example.org", "Contacto · Marina Sol", "Llamar", "Correo")
        val current = mutableStateOf(first)
        val paint = mapOf("text" to 0xff223344L, "textMuted" to 0xff445566L, "wash" to 0xfff2f1f0L,
            "accent" to 0xff003377L, "avatarNeutral" to 0xffeeeeeeL, "avatarNeutralForeground" to 0xff333333L)
        ui.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, 1.7f)) {
                Box(Modifier.width(185.dp)) {
                    ContactCard(current.value, paint, actions::add, { actions.add("hold") })
                }
            }
        }
        val call = ui.onNodeWithTag("gemie-contact-message")
        val email = ui.onNodeWithTag("gemie-contact-add")
        ui.onNodeWithText("MS").assertExists()
        ui.onNodeWithContentDescription(first.accessibilityLabel).assertExists()
        ui.onAllNodes(hasClickAction()).assertCountEquals(2)
        val callWidth = call.getUnclippedBoundsInRoot().let { it.right - it.left }
        email.assertWidthIsEqualTo(callWidth)
        call.performTouchInput { longClick() }
        email.performTouchInput { click() }
        call.performTouchInput { click() }
        ui.runOnIdle {
            assertEquals(listOf("hold", "email", "call"), actions)
            current.value = first.copy(email = null)
        }
        ui.onAllNodes(hasClickAction()).assertCountEquals(1)
        call.assertWidthIsEqualTo(185.dp)
        ui.runOnIdle { current.value = first.copy(call = null, email = null) }
        ui.onAllNodes(hasClickAction()).assertCountEquals(0)
        ui.onNodeWithText(first.name).assertExists()
    }
}
