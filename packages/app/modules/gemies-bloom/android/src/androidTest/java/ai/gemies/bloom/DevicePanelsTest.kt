package ai.gemies.bloom

import android.view.View
import android.widget.Button
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.action.ViewActions.click as clickView
import androidx.test.espresso.matcher.ViewMatchers.withText
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.uimanager.ThemedReactContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.islands.BloomHostedSlot
import so.oxy.bloom.islands.BloomIslandView
import so.oxy.bloom.islands.BloomIslandViewManager
import so.oxy.bloom.islands.IslandRegistry

class DevicePanelsTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Suppress("DEPRECATION")
    fun reordersTheSameNativeChildrenAndKeepsTheirClickHandlers() {
        val manager = BloomIslandViewManager()
        lateinit var host: BloomIslandView
        lateinit var first: Button
        lateinit var second: Button
        val pressed = mutableListOf<String>()
        compose.runOnUiThread {
            val activity = compose.activity
            val context = ThemedReactContext(BridgeReactContext(activity), activity, "fixture", 1)
            fun button(label: String) = Button(activity).apply {
                id = View.generateViewId()
                text = label
                setOnClickListener { pressed.add(label) }
            }
            first = button("First fixture child")
            second = button("Second fixture child")
            IslandRegistry.register("HostedDeviceSlotTest") { _, _ ->
                Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
                    BloomHostedSlot(0, 220f, 48f)
                    BloomHostedSlot(1, 220f, 48f)
                }
            }
            host = BloomIslandView(context)
            manager.setHostContentSlots(host, true)
            manager.addView(host, first, 0)
            manager.addView(host, second, 1)
            host.setIsland("HostedDeviceSlotTest")
            host.setProps("{}")
            activity.actionBar?.hide()
            activity.setContentView(host)
        }
        fun windowY(view: View) = IntArray(2).also { view.getLocationOnScreen(it) }[1]
        onView(withText("First fixture child")).perform(clickView())
        compose.runOnIdle {
            assertTrue(windowY(first) < windowY(second))
            assertSame(first, manager.getChildAt(host, 0))
            manager.removeViewAt(host, 0)
            manager.addView(host, first, 1)
        }
        onView(withText("Second fixture child")).perform(clickView())
        compose.runOnIdle {
            assertSame(first, manager.getChildAt(host, 1))
            assertTrue(windowY(first) > windowY(second))
            manager.removeViewAt(host, 1)
            assertNull(first.parent)
            assertSame(second, manager.getChildAt(host, 0))
            assertEquals(listOf("First fixture child", "Second fixture child"), pressed)
        }
    }

    @Test
    fun overviewAndDetailsDispatchTheDisplayedDevicePermissionAndAgent() {
        GemieSettingsPanels.register()
        val overview = IslandRegistry.islands.getValue("DevicesOverview")
        val details = IslandRegistry.islands.getValue("DeviceDetails")
        val selected = mutableStateOf(false)
        val events = mutableListOf<Pair<String, String>>()
        val slot = """{"index":0,"width":22,"height":22}"""
        val phones = """{"thisDevice":"Local","paired":"Paired","isNative":true,
            "placeholder":$slot,"localPhone":{"id":"pixel","name":"Pixel fixture","os":"Android","icon":$slot},
            "otherDevices":[{"id":"tablet","name":"Tablet fixture","os":"Android","icon":$slot}]}"""
        val settings = """{"name":"Tablet fixture","info":[{"label":"OS","value":"Android fixture"}],
            "permissionsTitle":"Capabilities","permissions":[{"id":"contacts","label":"Contacts","detail":"Read device contacts","enabled":false}],
            "agentsTitle":"Agents","agents":[{"id":"mira","label":"Mira","avatar":$slot,"enabled":true}],
            "editable":true,"back":$slot,"note":$slot,"disconnectLabel":"Unpair device"}"""
        compose.setContent {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (selected.value) details(settings) { event, json -> events.add(event to json) }
                else overview(phones) { event, json ->
                    events.add(event to json)
                    if (event == "open") selected.value = true
                }
            }
        }

        compose.onNodeWithText("Tablet fixture").performTouchInput { click() }
        compose.onNodeWithText("Pixel fixture").assertDoesNotExist()
        compose.onNodeWithText("Android fixture").assertExists()
        compose.onNodeWithContentDescription("Contacts").performScrollTo().performTouchInput { click() }
        compose.onNodeWithContentDescription("Mira").performScrollTo().performTouchInput { click() }
        compose.onNodeWithText("Unpair device").performScrollTo().performTouchInput { click() }
        compose.runOnIdle {
            assertEquals(listOf(
                "open" to "\"tablet\"", "permission" to "[\"contacts\",true]",
                "agent" to "[\"mira\",false]", "disconnect" to "null",
            ), events)
        }
    }
}
