package ai.gemies.bloom

import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.assertion.ViewAssertions.matches
import androidx.test.espresso.matcher.ViewMatchers.isDisplayed
import androidx.test.espresso.matcher.ViewMatchers.withText
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandView
import so.oxy.bloom.islands.BloomIslandViewManager
import so.oxy.bloom.islands.IslandRegistry

class ProactiveSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Suppress("DEPRECATION")
    fun rendersTheHostPlaceholderThenErrorAndRoundTripsThePreference() {
        GemieSettingsPanels.register()
        val panel = IslandRegistry.islands.getValue("ProactiveSettings")
        val events = mutableListOf<Pair<String, String>>()
        val model = JSONObject("""{
            "loading":true,"unavailable":true,"enabled":false,
            "placeholder":{"index":0,"width":220,"height":48},
            "errorLabel":"Unavailable","sectionTitle":"Email","alertLabel":"Important mail",
            "alertDescription":"Get important alerts","limitsLabel":"Limits","limitsDescription":"Three per day"
        }""")
        lateinit var host: BloomIslandView
        compose.runOnUiThread {
            val activity = compose.activity
            val context = ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1)
            IslandRegistry.register("ProactiveSettingsTest") { raw, _ ->
                panel(raw) { name, json ->
                    events.add(name to json)
                    host.setProps(model.put("enabled", json.toBooleanStrict()).toString())
                }
            }
            host = BloomIslandView(context)
            val manager = BloomIslandViewManager()
            manager.setHostContentSlots(host, true)
            manager.addView(host, TextView(activity).apply { text = "Loading fixture" }, 0)
            host.setIsland("ProactiveSettingsTest")
            host.setProps(model.toString())
            activity.actionBar?.hide()
            activity.setContentView(host)
        }
        onView(withText("Loading fixture")).check(matches(isDisplayed()))
        val toggle = compose.onNodeWithContentDescription("Important mail")
        toggle.assertDoesNotExist()

        compose.runOnIdle { host.setProps(model.put("loading", false).put("placeholder", JSONObject.NULL).toString()) }
        compose.onNodeWithText("Unavailable").assertExists()
        toggle.assertDoesNotExist()

        compose.runOnIdle { host.setProps(model.put("unavailable", false).toString()) }
        compose.onNodeWithText("Three per day").assertExists()
        toggle.assertIsOff().performClick()
        toggle.assertIsOn().performClick()
        toggle.assertIsOff()
        compose.runOnIdle { assertEquals(listOf("onChange" to "true", "onChange" to "false"), events) }
    }
}
