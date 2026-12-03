package ai.gemies.bloom

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import bloom.gemies.chatattachments.ChatPoll
import bloom.gemies.chatattachments.ChatPollChoice
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import org.json.JSONObject
import so.oxy.bloom.ui.Font
import so.oxy.bloom.ui.Text
import so.oxy.bloom.ui.parseThemeColors

internal data class PollChoice(val id: String, val label: String, val percent: Int, val picked: Boolean)
internal data class Ballot(
    val question: String, val hint: String, val footer: String, val undo: String,
    val results: Boolean, val busy: Boolean, val options: List<PollChoice>,
) {
    companion object {
        fun read(value: String): Ballot {
            val data = JSONObject(value)
            val rows = data.getJSONArray("options")
            return Ballot(data.getString("question"), data.getString("hint"), data.getString("footer"),
                data.getString("undoLabel"), data.getBoolean("results"), data.getBoolean("busy"),
                List(rows.length()) { index -> rows.getJSONObject(index).run {
                    PollChoice(getString("id"), getString("label"), getInt("percent"), getBoolean("selected"))
                } })
        }
    }
}

@Composable
internal fun ChatBallot(ballot: Ballot, paints: Map<String, Long>, onVote: (String?) -> Unit,
    onHold: (() -> Unit)?, modifier: Modifier = Modifier) {
    fun color(name: String) = paints[name]?.let { Color(it) } ?: Color.Transparent
    val byId = remember(ballot.options) { ballot.options.associateBy { it.id } }
    val ids = remember(ballot.options) { ballot.options.map { it.id } }
    ChatPoll(ballot.question, ballot.hint, ids, ballot.footer, color("text"), color("textMuted"),
        choice = { id ->
            val option = byId.getValue(id)
            val row = Modifier.fillMaxWidth().testTag("gemie-poll-option-$id")
            val interactive = if (ballot.results) row.clearAndSetSemantics {
                contentDescription = option.label
                progressBarRangeInfo = ProgressBarRangeInfo(option.percent.toFloat(), 0f..100f)
                stateDescription = "${option.percent}%"
            } else row.clip(RoundedCornerShape(10.dp))
                .combinedClickable(enabled = !ballot.busy, role = Role.RadioButton,
                    onLongClick = onHold, onClick = { onVote(id) })
                .semantics { selected = option.picked }
            Box(interactive) {
                ChatPollChoice(option.label, if (ballot.results) "${option.percent}%" else "",
                    color("text"), color("textMuted"), option.picked, color("rail"), color("accent"), color("onAccent"),
                    meter = {
                        Canvas(Modifier.fillMaxWidth().height(4.dp)) {
                            val radius = CornerRadius(size.height / 2)
                            drawRoundRect(color("rail"), cornerRadius = radius)
                            val length = size.width * option.percent / 100
                            if (length > 0) {
                                val left = if (layoutDirection == LayoutDirection.Rtl) size.width - length else 0f
                                drawRoundRect(color("accent"), Offset(left, 0f), Size(length, size.height), radius)
                            }
                        }
                    })
            }
        }, hasAction = ballot.undo.isNotEmpty(), action = {
            Box(Modifier.fillMaxWidth().clip(CircleShape).background(color("wash"))
                .testTag("gemie-poll-action").combinedClickable(enabled = !ballot.busy, role = Role.Button,
                    onLongClick = onHold, onClick = { onVote(null) })
                .padding(vertical = 7.dp), contentAlignment = Alignment.Center) {
                Text(ballot.undo, font = Font.body2, weight = androidx.compose.ui.text.font.FontWeight.Medium, foreground = color("accent"))
            }
        }, modifier = modifier)
}

internal class ChatPollHost(react: ThemedReactContext) : GemieComposeHost(react) {
    var ballot by mutableStateOf<Ballot?>(null)
    var paints by mutableStateOf<Map<String, Long>>(emptyMap())
    var canHold by mutableStateOf(false)

    @Composable override fun Content() {
        val current = ballot ?: return
        if (paints.isEmpty()) return
        val density = LocalDensity.current
        Box(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)) {
            ChatBallot(current, paints,
                onVote = { id -> emit("topPollVote", Arguments.createMap().apply { putString("optionId", id) }) },
                onHold = if (canHold) ({ emit("topPollHold") }) else null,
                modifier = Modifier.onSizeChanged { box ->
                    emit("topPollSize", Arguments.createMap().apply { putDouble("height", with(density) { box.height.toDp().value.toDouble() }) })
                })
        }
    }
}

internal class ChatPollManager : SimpleViewManager<ChatPollHost>() {
    companion object { const val NAME = "GemiesChatPoll" }

    override fun getName() = NAME
    override fun createViewInstance(context: ThemedReactContext) = ChatPollHost(context)
    override fun getExportedCustomDirectEventTypeConstants() = mapOf(
        "topPollVote" to mapOf("registrationName" to "onPollVote"),
        "topPollHold" to mapOf("registrationName" to "onPollHold"),
        "topPollSize" to mapOf("registrationName" to "onPollSize"),
    )
    @ReactProp(name = "ballot") fun ballot(view: ChatPollHost, value: String?) { view.ballot = value?.let(Ballot::read) }
    @ReactProp(name = "paint") fun paint(view: ChatPollHost, value: String?) { view.paints = parseThemeColors(value).orEmpty() }
    @ReactProp(name = "canHold") fun canHold(view: ChatPollHost, value: Boolean) { view.canHold = value }
}
