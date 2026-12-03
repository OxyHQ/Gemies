package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ChatLinkTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun coverAndTextReflowAtLargeScaleAndRemainWithinTheSameColumnInRtl() {
        val heading = "A long title with words that wrap across a narrow viewport"
        val image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/6mcAAAAASUVORK5CYII="
        val data = mutableStateOf(LinkPreviewData("Site", heading, "A description that wraps.", false, image, 12.0))
        val rtl = mutableStateOf(false)
        val paint = mapOf("textColor" to 0xff111111L, "mutedColor" to 0xff444444L,
            "accent" to 0xff112255L, "placeholderColor" to 0xffccccccL)
        ui.setContent {
            CompositionLocalProvider(
                LocalDensity provides Density(LocalDensity.current.density, 1.7f),
                LocalLayoutDirection provides if (rtl.value) LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) {
                Box(Modifier.width(185.dp)) { LinkContent(data.value, paint, Modifier.testTag("preview")) }
            }
        }
        val bounds = ui.onNodeWithTag("preview")
        val full = bounds.getUnclippedBoundsInRoot()
        ui.onNodeWithText("SITE").assertIsDisplayed()
        ui.onNodeWithText(heading).assertIsDisplayed()
        assertEquals(185f, (full.right - full.left).value, 1f)
        ui.runOnIdle { rtl.value = true; data.value = data.value.copy(inline = true, coverRadius = 10.0) }
        val compact = bounds.getUnclippedBoundsInRoot()
        val title = ui.onNodeWithText(heading).getUnclippedBoundsInRoot()
        assertEquals((full.right - full.left).value, (compact.right - compact.left).value, 1f)
        assertTrue((full.bottom - full.top) > (compact.bottom - compact.top))
        assertTrue(title.left >= compact.left + 56.dp)
        assertTrue(title.right <= compact.right + 1.dp)
        ui.runOnIdle { data.value = data.value.copy(site = "", detail = "", image = "") }
        ui.onNodeWithText(heading).assertIsDisplayed()
        assertTrue(bounds.getUnclippedBoundsInRoot().let { it.bottom - it.top } < (compact.bottom - compact.top))
    }
}
