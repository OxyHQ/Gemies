package ai.gemies.bloom

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.ui.BloomThemeProvider

class SkillShelfTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun keepsABoundedViewportAndDeliversOpenInstallAndPagination() {
        val rows =
            List(100) {
                ShelfBook(
                    "skill-$it",
                    "Skill $it",
                    "Oxy",
                    "Aug 2026",
                    "d7a908".repeat(54),
                    installed = it == 0,
                    actionLabel = if (it == 0) "Already installed" else "Install Skill $it",
                )
            }
        val actions = mutableListOf<Pair<String, String>>()
        lateinit var input: InputModeManager
        compose.setContent {
            input = LocalInputModeManager.current
            BloomThemeProvider {
                Column(Modifier.fillMaxWidth()) {
                    CatalogueShelf("Official", rows, dark = false, canPage = true) { action, id ->
                        actions += action to id
                    }
                }
            }
        }
        compose.onNodeWithText("Official").assertIsDisplayed()
        compose.onNodeWithContentDescription("Already installed").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Skill 1").assertHasClickAction().performClick()
        compose
            .onNodeWithContentDescription("Install Skill 1")
            .assertWidthIsEqualTo(24.dp)
            .assertHeightIsEqualTo(24.dp)
            .assertIsEnabled()
            .performClick()
        compose.onNodeWithContentDescription("Skill 80").assertDoesNotExist()
        val books = hasContentDescription("Skill ", substring = true) and hasClickAction()
        assertTrue(compose.onAllNodes(books).fetchSemanticsNodes().size < 18)
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(99)
        compose.runOnIdle { input.requestInputMode(InputMode.Keyboard) }
        val lastBook = compose.onNodeWithContentDescription("Skill 99")
        lastBook.assertIsDisplayed().performSemanticsAction(SemanticsActions.RequestFocus)
        lastBook.assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        compose.onNodeWithContentDescription("Install Skill 99").assertHasClickAction()
        compose.runOnIdle {
            assertEquals(
                listOf(
                    "open" to "skill-1",
                    "install" to "skill-1",
                    "more" to "",
                    "open" to "skill-99",
                ),
                actions,
            )
        }
    }
}
