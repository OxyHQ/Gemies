package ai.gemies.bloom

import android.widget.Button
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.withText
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandView
import so.oxy.bloom.islands.BloomIslandViewManager
import so.oxy.bloom.islands.IslandRegistry

class GeneralSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Suppress("DEPRECATION")
    fun aGuestSignsInWithTheSameHapticsControlAndRealAccountActions() {
        fun slot(index: Int, width: Int) = JSONObject().put("index", index).put("width", width).put("height", 48)
        val model = JSONObject("""{
            "limitsLabel":"Limits","manageLimits":"Manage limits","appLabel":"App",
            "languageLabel":"Language","languageDescription":"Display language","languages":"Open languages",
            "appearance":{"label":"Appearance","value":"system","choices":[{"label":"System","value":"system"},{"label":"Dark","value":"dark"}]},
            "accent":{"label":"Accent","value":"blue","choices":[{"label":"Blue","value":"blue"},{"label":"Green","value":"green"}]},
            "hapticsLabel":"Haptics","logoutLabel":"Session"
        }""").put("hapticsControl", slot(0, 110))
        val events = mutableListOf<String>()
        GemieSettingsPanels.register()
        val panel = IslandRegistry.islands.getValue("GeneralSettings")
        val manager = BloomIslandViewManager()
        lateinit var host: BloomIslandView
        lateinit var haptics: Button
        fun action(label: String) = Button(compose.activity).apply {
            text = label
            isAllCaps = false
            setOnClickListener { events += label }
        }
        compose.runOnUiThread {
            val activity = compose.activity
            val context = ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1)
            IslandRegistry.register("GeneralSettingsTest") { props, _ ->
                panel(props) { name, json ->
                    when (name) {
                        "onAccent", "onAppearance" -> {
                            val value = JSONTokener(json).nextValue() as String
                            val preference = if (name == "onAccent") "accent" else "appearance"
                            model.getJSONObject(preference).put("value", value)
                            events += "$name:$value"
                            host.setProps(model.toString())
                        }
                        else -> { assertEquals("null", json); events += name }
                    }
                }
            }
            host = BloomIslandView(context)
            manager.setHostContentSlots(host, true)
            haptics = action("Buzz")
            manager.addView(host, haptics, 0)
            host.setIsland("GeneralSettingsTest")
            host.setProps(model.toString())
            activity.actionBar?.hide()
            val page = FrameLayout(activity).apply { addView(host) }
            ViewCompat.setOnApplyWindowInsetsListener(page) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
            activity.setContentView(page)
        }
        compose.onNodeWithText("Limits").assertDoesNotExist()
        compose.onNodeWithText("Session").assertDoesNotExist()
        onView(withText("Buzz")).perform(click())
        compose.runOnIdle {
            manager.addView(host, action("Upgrade"), 0)
            manager.addView(host, action("Sign out"), 2)
            host.setProps(model.put("plan", slot(0, 300)).put("hapticsControl", slot(1, 110))
                .put("logoutControl", slot(2, 110)).toString())
        }
        onView(withText("Upgrade")).perform(click())
        compose.runOnIdle { assertEquals(listOf("Buzz", "Upgrade"), events) }
        compose.onNodeWithText("Manage limits").performClick()
        compose.onNodeWithText("Open languages").performClick()
        compose.onNodeWithContentDescription("Appearance").performClick()
        compose.onNodeWithText("Dark").performClick()
        compose.onNodeWithContentDescription("Accent").performClick()
        compose.onNodeWithText("Green").performClick()
        compose.onNodeWithContentDescription("Appearance").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Dark"))
        onView(withText("Buzz")).perform(click())
        onView(withText("Sign out")).perform(click())
        compose.runOnIdle {
            assertSame(haptics, manager.getChildAt(host, 1))
            assertEquals(listOf("Buzz", "Upgrade", "onLimits", "onLanguage", "onAppearance:dark", "onAccent:green", "Buzz", "Sign out"), events)
        }
    }
}
