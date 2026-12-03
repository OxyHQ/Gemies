package ai.gemies.bloom

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import bloom.gemies.chatattachments.MessageLinkContent
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import org.json.JSONObject
import so.oxy.bloom.ui.ContentFit
import so.oxy.bloom.ui.Image
import so.oxy.bloom.ui.parseThemeColors

internal data class LinkPreviewData(
    val site: String, val heading: String, val detail: String, val inline: Boolean,
    val image: String, val coverRadius: Double,
) {
    companion object {
        fun from(raw: String): LinkPreviewData {
            val data = JSONObject(raw)
            return LinkPreviewData(data.optString("site"), data.getString("heading"), data.optString("detail"),
                data.optBoolean("inline"), data.optString("image"), data.optDouble("coverRadius", 0.0))
        }
    }
}

@Composable
internal fun LinkContent(data: LinkPreviewData, paint: Map<String, Long>, modifier: Modifier = Modifier) {
    fun color(key: String) = paint[key]?.let { Color(it) } ?: Color.Transparent
    MessageLinkContent(
        site = data.site, heading = data.heading, detail = data.detail, accent = color("accent"),
        textColor = color("textColor"), mutedColor = color("mutedColor"), hasCover = data.image.isNotEmpty(),
        inline = data.inline, modifier = modifier,
        cover = {
            val shape = RoundedCornerShape(data.coverRadius.dp)
            Image(source = data.image, contentFit = ContentFit.cover,
                modifier = Modifier.fillMaxSize().clip(shape).background(color("placeholderColor")))
        },
    )
}

internal class ChatLinkHost(react: ThemedReactContext) : GemieComposeHost(react) {
    var link by mutableStateOf<LinkPreviewData?>(null)
    var paint by mutableStateOf<Map<String, Long>>(emptyMap())

    @Composable
    override fun Content() {
        val data = link ?: return
        if (paint.isEmpty()) return
        val density = LocalDensity.current
        Box(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)) {
            LinkContent(data, paint, Modifier.onSizeChanged {
                emit("topLinkContentSize", Arguments.createMap().apply {
                    putDouble("height", with(density) { it.height.toDp().value.toDouble() })
                })
            })
        }
    }
}

internal class ChatLinkManager : SimpleViewManager<ChatLinkHost>() {
    override fun getName() = "GemiesChatLink"
    override fun createViewInstance(react: ThemedReactContext) = ChatLinkHost(react)
    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mutableMapOf("topLinkContentSize" to mapOf("registrationName" to "onLinkContentSize"))
    @ReactProp(name = "link") fun link(view: ChatLinkHost, value: String?) { view.link = value?.let(LinkPreviewData::from) }
    @ReactProp(name = "paint") fun paint(view: ChatLinkHost, value: String?) { view.paint = parseThemeColors(value).orEmpty() }
}
