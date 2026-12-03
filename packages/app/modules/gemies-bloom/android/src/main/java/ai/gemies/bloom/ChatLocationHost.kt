package ai.gemies.bloom

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import bloom.gemies.chatattachments.ChatLocation
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import so.oxy.bloom.ui.parseThemeColors

private class PlaceEvent(surface: Int, id: Int, private val event: String, private val body: WritableMap) :
    Event<PlaceEvent>(surface, id) {
    override fun getEventName() = event
    override fun getEventData() = body
    override fun canCoalesce() = event == "topPlaceSize"
}

@Composable
internal fun MapGrid(wash: Color, border: Color) {
    Canvas(Modifier.fillMaxSize()) {
        drawRect(wash)
        val cell = 28.dp.toPx()
        val stroke = 1.dp.toPx()
        var x = cell - stroke / 2
        while (x < size.width) {
            drawLine(border, Offset(x, 0f), Offset(x, size.height), stroke)
            x += cell
        }
        var y = cell - stroke / 2
        while (y < size.height) {
            drawLine(border, Offset(0f, y), Offset(size.width, y), stroke)
            y += cell
        }
    }
}

internal class ChatLocationHost(private val react: ThemedReactContext) : GemieComposeHost(react) {
    var title by mutableStateOf("")
    var address by mutableStateOf("")
    var mapLabel by mutableStateOf("")
    var canHold by mutableStateOf(false)
    var paint by mutableStateOf<Map<String, Long>>(emptyMap())

    private fun emit(event: String, body: WritableMap = Arguments.createMap()) {
        if (!react.hasActiveReactInstance()) return
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(react, id) ?: return
        dispatcher.dispatchEvent(PlaceEvent(UIManagerHelper.getSurfaceId(this), id, event, body))
    }

    @Composable
    override fun Content() {
        val density = LocalDensity.current
        // Yoga owns the outer height. Measure text at its actual width and system font scale.
        Box(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)) {
            if (paint.isNotEmpty()) {
                fun color(name: String) = paint[name]?.let { Color(it) } ?: Color.Transparent
                ChatLocation(
                    title, address, mapLabel, 100.0, color("text"), color("textMuted"), color("accent"),
                    map = { MapGrid(color("wash"), color("border")) },
                    onOpen = { emit("topPlaceOpen") },
                    onHold = if (canHold) ({ emit("topPlaceHold") }) else null,
                    modifier = Modifier.onSizeChanged { size ->
                        val height = with(density) { size.height.toDp().value.toDouble() }
                        emit("topPlaceSize", Arguments.createMap().apply { putDouble("height", height) })
                    }
                )
            }
        }
    }
}

internal class ChatLocationManager : SimpleViewManager<ChatLocationHost>() {
    override fun getName() = "GemiesChatLocation"
    override fun createViewInstance(react: ThemedReactContext) = ChatLocationHost(react)
    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mutableMapOf("topPlaceOpen" to mapOf("registrationName" to "onPlaceOpen"),
                     "topPlaceHold" to mapOf("registrationName" to "onPlaceHold"),
                     "topPlaceSize" to mapOf("registrationName" to "onPlaceSize"))

    @ReactProp(name = "title") fun title(view: ChatLocationHost, value: String?) { view.title = value.orEmpty() }
    @ReactProp(name = "address") fun address(view: ChatLocationHost, value: String?) { view.address = value.orEmpty() }
    @ReactProp(name = "mapLabel") fun label(view: ChatLocationHost, value: String?) { view.mapLabel = value.orEmpty() }
    @ReactProp(name = "canHold") fun canHold(view: ChatLocationHost, value: Boolean) { view.canHold = value }
    @ReactProp(name = "paint") fun paint(view: ChatLocationHost, value: String?) { view.paint = parseThemeColors(value).orEmpty() }
}
