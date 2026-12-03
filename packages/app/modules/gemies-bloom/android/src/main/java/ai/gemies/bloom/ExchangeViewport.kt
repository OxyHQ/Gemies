package ai.gemies.bloom

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import bloom.gemies.exchangepresentation.ExchangeBubble
import bloom.gemies.exchangepresentation.ExchangeRow
import kotlinx.coroutines.delay
import so.oxy.bloom.ui.*
import kotlin.math.floor
import kotlin.math.ceil

internal data class ExchangeLabels(val actions: String, val copy: String, val select: String, val preview: String)
internal data class ReadingPosition(val id: String, val offset: Int, val atEnd: Boolean)

/** One scrolling owner. Each visible bubble, its portrait, and its controls are composables in this window. */
@Composable
internal fun ExchangeViewport(
    rows: List<ExchangeRow>,
    selected: Set<String>,
    labels: ExchangeLabels,
    initial: ReadingPosition?,
    canOpenAuthor: Boolean,
    onAuthor: (String) -> Unit,
    onCopy: (String) -> Unit,
    onSelect: (String) -> Unit,
    onPosition: (ReadingPosition) -> Unit,
    avatar: @Composable (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (rows.isEmpty()) return
    val indices = remember(rows) { rows.withIndex().associate { it.value.id to it.index } }
    val state = rememberLazyListState(
        initialFirstVisibleItemIndex = initial?.takeUnless { it.atEnd }?.let { indices[it.id] } ?: rows.lastIndex,
        initialFirstVisibleItemScrollOffset = initial?.takeUnless { it.atEnd }?.offset ?: 0,
    )
    val currentRows by rememberUpdatedState(rows)
    val report by rememberUpdatedState(onPosition)
    LaunchedEffect(state) {
        snapshotFlow {
            if (state.isScrollInProgress || state.layoutInfo.visibleItemsInfo.isEmpty()) null
            else currentRows.getOrNull(state.firstVisibleItemIndex)?.let {
                ReadingPosition(it.id, state.firstVisibleItemScrollOffset, !state.canScrollForward)
            }
        }.collect { if (it != null) report(it) }
    }
    // A reader at the end stays with a new segment. Earlier messages can be prepended at the same time.
    var lastId by remember { mutableStateOf(rows.last().id) }
    var followedEnd by remember { mutableStateOf(initial?.atEnd != false) }
    LaunchedEffect(state) {
        snapshotFlow { if (state.isScrollInProgress) null else !state.canScrollForward }
            .collect { if (it != null) followedEnd = it }
    }
    LaunchedEffect(rows.last().id) {
        val next = rows.last().id
        if (lastId != next && selected.isEmpty() && followedEnd) state.scrollToItem(rows.lastIndex)
        lastId = next
    }
    val quoteInset = with(LocalDensity.current) { 12.dp.roundToPx() }
    var activeQuote by remember { mutableStateOf<String?>(null) }
    var quoteRequest by remember { mutableIntStateOf(0) }
    LaunchedEffect(quoteRequest) {
        val id = activeQuote ?: return@LaunchedEffect
        indices[id]?.let { state.animateScrollToItem(it, -quoteInset) }
        delay(1000)
        activeQuote = null
    }
    BoxWithConstraints(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        val rail = minOf(maxWidth, 768.dp)
        val inner = rail - 32.dp - if (selected.isNotEmpty()) 32.dp else 0.dp
        val maxBubble = minOf(inner * .8f, inner - if (selected.isEmpty()) 52.dp else 0.dp).coerceAtLeast(25.dp)
        LazyColumn(Modifier.fillMaxHeight().width(rail), state = state) {
            items(rows, key = { it.id }) { row ->
                var menuOpen by remember { mutableStateOf(false) }
                val tint = Colors.primary
                Box(Modifier.fillMaxWidth().then(if (activeQuote == row.id) Modifier.background(tint.copy(alpha = .09f)) else Modifier)) {
                    ExchangeBubble(
                        row, maxBubble.value.toDouble(), selected.isNotEmpty(), canOpenAuthor,
                        fittedText = { FittedMessageText(row.text, row.mine) },
                        avatar = { avatar(row.authorId) },
                        actionsControl = {
                            Box(Modifier.size(44.dp).clickable(role = Role.Button) { menuOpen = true }
                                .semantics { contentDescription = labels.actions }, contentAlignment = Alignment.Center) {
                                Icon(Icons.more, IconSize._18, Colors.muted)
                                if (menuOpen) Popup(onDismissRequest = { menuOpen = false }, properties = PopupProperties(focusable = true)) {
                                    val shape = RoundedCornerShape(Corner.md)
                                    Column(Modifier.widthIn(min = 180.dp).clip(shape).bloomMaterial(shape, Colors.card)) {
                                        Item(labels.copy, onPress = { menuOpen = false; onCopy(row.id) })
                                        Item(labels.select, onPress = { menuOpen = false; onSelect(row.id) })
                                    }
                                }
                            }
                        },
                        selectionControl = {
                            val checked = row.id in selected
                            val ink = Colors.muted
                            Box(Modifier.size(24.dp).toggleable(value = checked, role = Role.Checkbox, onValueChange = { onSelect(row.id) })
                                .semantics { contentDescription = labels.preview.replace("{text}", row.text.take(120)) }, contentAlignment = Alignment.Center) {
                                if (checked) Icon(Icons.checkboxCircleFill, IconSize._22, tint)
                                else Canvas(Modifier.size(18.dp)) { drawCircle(ink, radius = size.minDimension / 2 - 1.dp.toPx(), style = Stroke(1.5.dp.toPx())) }
                            }
                        },
                        onAuthor = { onAuthor(row.authorId) }, onActions = { menuOpen = true }, onSelect = { onSelect(row.id) },
                        onQuote = { if (indices.containsKey(row.quoteId)) { activeQuote = row.quoteId; quoteRequest++ } },
                    )
                }
            }
        }
    }
}

/** Size the bubble to the glyphs from its actual text layout. The same paragraph is measured once. */
@Composable
private fun FittedMessageText(text: String, mine: Boolean) {
    val style = textStyleOf(Font.body, TextUnit.Unspecified).copy(
        color = if (mine) Colors.onPrimary else Colors.foreground,
        fontFamily = BloomFonts.sans(),
    )
    val layout = remember(text, style) { arrayOfNulls<TextLayoutResult>(1) }
    Layout(content = { BasicText(text, style = style, onTextLayout = { layout[0] = it }) }) { children, constraints ->
        val child = children.single().measure(constraints.copy(minWidth = 0))
        val paragraph = layout[0]
        val left = paragraph?.let { (0 until it.lineCount).minOfOrNull(it::getLineLeft) } ?: 0f
        val right = paragraph?.let { (0 until it.lineCount).maxOfOrNull(it::getLineRight) } ?: child.width.toFloat()
        val x = floor(left).toInt().coerceAtLeast(0)
        val fitted = (ceil(right).toInt() - x).coerceIn(constraints.minWidth, child.width)
        layout(fitted, child.height) { child.place(-x, 0) }
    }
}
