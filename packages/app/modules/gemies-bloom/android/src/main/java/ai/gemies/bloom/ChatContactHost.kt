package ai.gemies.bloom

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import bloom.gemies.chatattachments.ChatContact
import bloom.gemies.chatattachments.ChatContactAction
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import org.json.JSONObject
import so.oxy.bloom.ui.Avatar
import so.oxy.bloom.ui.LocalThemeColors
import so.oxy.bloom.ui.parseThemeColors

internal data class ContactCardData(
    val name: String, val initials: String, val detail: String, val accessibilityLabel: String,
    val call: String?, val email: String?,
) {
    companion object {
        fun from(json: String): ContactCardData {
            val obj = JSONObject(json)
            return ContactCardData(
                obj.getString("name"), obj.getString("initials"), obj.getString("detail"), obj.getString("accessibilityLabel"),
                if (obj.isNull("call")) null else obj.getString("call"),
                if (obj.isNull("email")) null else obj.getString("email"),
            )
        }
    }
}

@Composable
internal fun ContactCard(
    contact: ContactCardData, paint: Map<String, Long>, onAction: (String) -> Unit,
    onHold: (() -> Unit)?, modifier: Modifier = Modifier,
) {
    fun color(name: String) = paint[name]?.let { Color(it) } ?: Color.Transparent
    CompositionLocalProvider(LocalThemeColors provides paint) {
        ChatContact(
            name = contact.name, detail = contact.detail, textColor = color("text"), mutedColor = color("textMuted"),
            hasCall = contact.call != null, hasEmail = contact.email != null,
            avatar = { Avatar(source = null, size = 44.dp, name = contact.name, initials = contact.initials) },
            action = { kind ->
                val call = kind == "call"
                val label = if (call) contact.call else contact.email
                if (label != null) {
                    val interactions = remember { MutableInteractionSource() }
                    val hover by interactions.collectIsHoveredAsState()
                    Box(Modifier.fillMaxWidth().clip(CircleShape)
                        .background(color(if (hover) "washStrong" else "wash"))
                        .hoverable(interactions).testTag(if (call) "gemie-contact-message" else "gemie-contact-add")
                        .combinedClickable(role = Role.Button, onLongClick = onHold, onClick = { onAction(kind) })) {
                        ChatContactAction(label = label, color = color(if (call) "accent" else "text"))
                    }
                }
            },
            modifier = modifier.semantics { contentDescription = contact.accessibilityLabel },
        )
    }
}

internal class ChatContactHost(react: ThemedReactContext) : GemieComposeHost(react) {
    var contact by mutableStateOf<ContactCardData?>(null)
    var canHold by mutableStateOf(false)
    var paint by mutableStateOf<Map<String, Long>>(emptyMap())

    @Composable
    override fun Content() {
        val data = contact ?: return
        if (paint.isEmpty()) return
        val density = LocalDensity.current
        Box(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)) {
            ContactCard(data, paint, onAction = { action ->
                emit("topContactPress", Arguments.createMap().apply { putString("action", action) })
            }, onHold = if (canHold) ({ emit("topContactHold") }) else null, modifier = Modifier.onSizeChanged {
                emit("topContactSize", Arguments.createMap().apply {
                    putDouble("height", with(density) { it.height.toDp().value.toDouble() })
                })
            })
        }
    }
}

internal class ChatContactManager : SimpleViewManager<ChatContactHost>() {
    companion object { const val NAME = "GemiesChatContact" }

    override fun getName() = NAME
    override fun createViewInstance(react: ThemedReactContext) = ChatContactHost(react)
    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mutableMapOf("topContactPress" to mapOf("registrationName" to "onContactPress"),
                     "topContactHold" to mapOf("registrationName" to "onContactHold"),
                     "topContactSize" to mapOf("registrationName" to "onContactSize"))

    @ReactProp(name = "contact") fun contact(view: ChatContactHost, value: String?) { view.contact = value?.let(ContactCardData::from) }
    @ReactProp(name = "paint") fun paint(view: ChatContactHost, value: String?) { view.paint = parseThemeColors(value).orEmpty() }
    @ReactProp(name = "canHold") fun canHold(view: ChatContactHost, value: Boolean) { view.canHold = value }
}
