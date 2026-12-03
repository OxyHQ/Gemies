package ai.gemies.bloom

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import bloom.gemies.exchangepresentation.ExchangeBubble
import bloom.gemies.exchangepresentation.ExchangeRow
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.coroutines.delay
import so.oxy.bloom.ui.*

internal data class ExchangeLabels(
    val actions: String,
    val copy: String,
    val select: String,
    val preview: String,
)

internal data class ReadingPosition(val id: String, val offset: Int, val atEnd: Boolean)

/**
 * One scrolling owner. Each visible bubble, its portrait, and its controls are composables in this
 * window.
 */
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
    oldestPageKey: String? = null,
    onOlder: (String) -> Unit = {},
    links: Map<String, LinkPreviewData> = emptyMap(),
    linkColors: Map<String, Long> = emptyMap(),
    onLink: (String) -> Unit = {},
) {
    if (rows.isEmpty()) return
    // Index zero is the bottom of the newest bubble, including when that bubble is taller
    // than the viewport. Keep the source in chronological order and reverse only its view.
    val newestFirst = remember(rows) { rows.asReversed() }
    val state =
        rememberLazyListState(
            initialFirstVisibleItemIndex =
                initial
                    ?.takeUnless { it.atEnd }
                    ?.let { position ->
                        newestFirst.indexOfFirst { it.id == position.id }.coerceAtLeast(0)
                    } ?: 0,
            initialFirstVisibleItemScrollOffset = initial?.takeUnless { it.atEnd }?.offset ?: 0,
        )
    val report by rememberUpdatedState(onPosition)
    LaunchedEffect(state) {
        snapshotFlow {
                val visible = state.layoutInfo.visibleItemsInfo.firstOrNull()
                if (state.isScrollInProgress || visible == null) null
                else
                    ReadingPosition(
                        visible.key as String,
                        state.firstVisibleItemScrollOffset,
                        !state.canScrollBackward,
                    )
            }
            .collect { if (it != null) report(it) }
    }
    val loadOlder by rememberUpdatedState(onOlder)
    var lastBoundary by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state, oldestPageKey, rows.size) {
        if (oldestPageKey == null || lastBoundary == oldestPageKey) return@LaunchedEffect
        snapshotFlow {
                val layout = state.layoutInfo
                val last = layout.visibleItemsInfo.lastOrNull()?.index
                layout.totalItemsCount == rows.size && last != null && last >= rows.size - 4
            }
            .collect { nearStart ->
                if (nearStart && lastBoundary != oldestPageKey) {
                    lastBoundary = oldestPageKey
                    loadOlder(oldestPageKey)
                }
            }
    }
    val newest = newestFirst.first().id
    var previousNewest by remember { mutableStateOf(newest) }
    SideEffect {
        if (previousNewest != newest) {
            val wasAtEnd =
                state.firstVisibleItemScrollOffset == 0 &&
                    state.layoutInfo.visibleItemsInfo.firstOrNull()?.key == previousNewest
            if (wasAtEnd && !state.isScrollInProgress && selected.isEmpty())
                state.requestScrollToItem(0)
            previousNewest = newest
        }
    }
    val quoteInset = with(LocalDensity.current) { 12.dp.roundToPx() }
    var activeQuote by remember { mutableStateOf<String?>(null) }
    var quoteRequest by remember { mutableIntStateOf(0) }
    LaunchedEffect(quoteRequest) {
        val id = activeQuote ?: return@LaunchedEffect
        val quoted = newestFirst.indexOfFirst { it.id == id }
        if (quoted >= 0) state.animateScrollToItem(quoted, -quoteInset)
        delay(1000)
        activeQuote = null
    }
    BoxWithConstraints(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        val rail = minOf(maxWidth, 768.dp)
        val inner = rail - 32.dp - if (selected.isNotEmpty()) 32.dp else 0.dp
        val maxBubble =
            minOf(inner * .8f, inner - if (selected.isEmpty()) 52.dp else 0.dp).coerceAtLeast(25.dp)
        LazyColumn(
            Modifier.fillMaxHeight().width(rail),
            state = state,
            reverseLayout = true,
            verticalArrangement = Arrangement.Bottom,
            contentPadding = PaddingValues(top = 16.dp, bottom = 12.dp),
        ) {
            items(newestFirst, key = { it.id }) { row ->
                var menuOpen by remember { mutableStateOf(false) }
                val tint = Colors.primary
                Box(
                    Modifier.fillMaxWidth()
                        .then(
                            if (activeQuote == row.id) Modifier.background(tint.copy(alpha = .09f))
                            else Modifier
                        )
                ) {
                    ExchangeBubble(
                        row,
                        maxBubble.value.toDouble(),
                        selected.isNotEmpty(),
                        canOpenAuthor,
                        fittedText = {
                            val link = links[row.id]
                            if (link == null) FittedMessageText(row.text, row.mine)
                            else ExchangeLink(link, linkColors, row.mine, selected.isNotEmpty(),
                                onOpen = { onLink(row.id) }, onHold = { menuOpen = true })
                        },
                        avatar = { avatar(row.authorId) },
                        actionsControl = {
                            Box(
                                Modifier.size(44.dp)
                                    .clickable(role = Role.Button) { menuOpen = true }
                                    .semantics { contentDescription = labels.actions },
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(Icons.more, IconSize._18, Colors.muted)
                                if (menuOpen)
                                    Popup(
                                        onDismissRequest = { menuOpen = false },
                                        properties = PopupProperties(focusable = true),
                                    ) {
                                        val shape = RoundedCornerShape(Corner.md)
                                        Column(
                                            Modifier.widthIn(min = 180.dp)
                                                .clip(shape)
                                                .bloomMaterial(shape, Colors.card)
                                        ) {
                                            if (row.canCopy)
                                                Item(
                                                    labels.copy,
                                                    onPress = {
                                                        menuOpen = false
                                                        onCopy(row.id)
                                                    },
                                                )
                                            Item(
                                                labels.select,
                                                onPress = {
                                                    menuOpen = false
                                                    onSelect(row.id)
                                                },
                                            )
                                        }
                                    }
                            }
                        },
                        selectionControl = {
                            val checked = row.id in selected
                            val ink = Colors.muted
                            Box(
                                Modifier.size(24.dp)
                                    .toggleable(
                                        value = checked,
                                        role = Role.Checkbox,
                                        onValueChange = { onSelect(row.id) },
                                    )
                                    .semantics {
                                        contentDescription =
                                            labels.preview.replace("{text}", row.text.take(120))
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (checked) Icon(Icons.checkboxCircleFill, IconSize._22, tint)
                                else
                                    Canvas(Modifier.size(18.dp)) {
                                        drawCircle(
                                            ink,
                                            radius = size.minDimension / 2 - 1.dp.toPx(),
                                            style = Stroke(1.5.dp.toPx()),
                                        )
                                    }
                            }
                        },
                        onAuthor = { onAuthor(row.authorId) },
                        onActions = { menuOpen = true },
                        onSelect = { onSelect(row.id) },
                        onQuote = {
                            if (row.quoteId.isNotEmpty()) {
                                activeQuote = row.quoteId
                                quoteRequest++
                            }
                        },
                    )
                }
            }
        }
    }
}

/** The card is measured in its message item, in the same LazyColumn layout as its neighbours. */
@Composable
private fun ExchangeLink(data: LinkPreviewData, colors: Map<String, Long>, mine: Boolean,
    selecting: Boolean, onOpen: () -> Unit, onHold: () -> Unit) {
    val text = if (mine) Colors.onPrimary else Colors.foreground
    val accent = if (mine) text else Colors.primary
    val muted = Colors.muted
    val ink = remember(mine, colors, text, accent, muted) {
        val tone = if (mine) "outgoing" else "incoming"
        fun color(role: String, fallback: Color) =
            colors[tone + role] ?: (fallback.toArgb().toLong() and 0xffffffffL)
        mapOf(
            "accent" to color("Accent", accent),
            "textColor" to color("Text", text),
            "mutedColor" to color("Muted", muted),
            "placeholderColor" to color("Placeholder", muted.copy(alpha = .16f)),
        )
    }
    val rule = Color(ink.getValue("accent"))
    val gestures = if (selecting) Modifier.clearAndSetSemantics {} else
        Modifier.combinedClickable(role = Role.Button, onClick = onOpen, onLongClick = onHold)
    LinkContent(data, ink,
        Modifier.width(260.dp).then(gestures).drawBehind {
            val width = 3.dp.toPx().coerceAtMost(size.width)
            val x = if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f
            drawRect(rule, Offset(x, 0f), Size(width, size.height))
        }.padding(start = 15.dp))
}

/**
 * Size the bubble to the glyphs from its actual text layout. The same paragraph is measured once.
 */
@Composable
private fun FittedMessageText(text: String, mine: Boolean) {
    val density = LocalDensity.current
    val body = Font.body
    // Compose scales an sp line height by its ratio to the font size. On Android's
    // nonlinear accessibility scale, convert each design token first, as native Text does.
    val leading = with(density) { (body.lineHeight.toPx() / body.fontSize.toPx()).em }
    val style =
        textStyleOf(body, leading)
            .copy(
                color = if (mine) Colors.onPrimary else Colors.foreground,
                fontFamily = BloomFonts.sans(),
            )
    val layout = remember(text, style) { arrayOfNulls<TextLayoutResult>(1) }
    Layout(content = { BasicText(text, style = style, onTextLayout = { layout[0] = it }) }) {
        children,
        constraints ->
        val child = children.single().measure(constraints.copy(minWidth = 0))
        val paragraph = layout[0]
        val left = paragraph?.let { (0 until it.lineCount).minOfOrNull(it::getLineLeft) } ?: 0f
        val right =
            paragraph?.let { (0 until it.lineCount).maxOfOrNull(it::getLineRight) }
                ?: child.width.toFloat()
        val x = floor(left).toInt().coerceAtLeast(0)
        val fitted = (ceil(right).toInt() - x).coerceIn(constraints.minWidth, child.width)
        layout(fitted, child.height) { child.place(-x, 0) }
    }
}
