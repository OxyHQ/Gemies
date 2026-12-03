package ai.gemies.bloom

import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.AbstractComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bloom.gemies.skillcatalogue.SkillBook
import bloom.gemies.skillcatalogue.SkillShelf
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.distinctUntilChanged
import so.oxy.bloom.ui.BloomThemeProvider
import so.oxy.bloom.ui.parseThemeColors

internal data class ShelfBook(
    val id: String,
    val title: String,
    val author: String,
    val date: String,
    val texture: String,
    val installed: Boolean,
    val actionLabel: String,
)

private class ShelfEvent(
    surface: Int,
    view: Int,
    private val action: String,
    private val bookId: String = "",
    private val measuredHeight: Double = 0.0,
) : Event<ShelfEvent>(surface, view) {
    override fun getEventName() = "topShelfAction"

    override fun getEventData() =
        Arguments.createMap().apply {
            putString("action", action)
            putString("id", bookId)
            if (action == "measure") putDouble("height", measuredHeight)
        }

    override fun canCoalesce() = false
}

/**
 * All the print belongs to the cover's single accessible action. Measure it at the user's font
 * scale and keep its layout alongside the texture while this cover is visible.
 */
@Composable
private fun BookFace(book: ShelfBook, dark: Boolean, print: TextMeasurer, open: () -> Unit) {
    Spacer(
        Modifier.size(110.dp, 165.dp)
            .clip(RoundedCornerShape(4.dp))
            .clickable(role = Role.Button, onClick = open)
            .clearAndSetSemantics {
                role = Role.Button
                contentDescription = book.title
                onClick {
                    open()
                    true
                }
            }
            .drawWithCache {
                val pixels =
                    if (book.texture.length == 54 * 6) {
                        val colors =
                            IntArray(54) { index ->
                                var color = 0
                                for (position in index * 6 until index * 6 + 6) {
                                    val digit = Character.digit(book.texture[position], 16)
                                    if (digit < 0) return@IntArray android.graphics.Color.BLACK
                                    color = (color shl 4) or digit
                                }
                                0xff000000.toInt() or color
                            }
                        Bitmap.createBitmap(colors, 6, 9, Bitmap.Config.ARGB_8888).asImageBitmap()
                    } else null
                val inset = 2.dp.roundToPx().toFloat()
                val pad = 7.7.dp.roundToPx().toFloat()
                val panel =
                    Rect(
                        inset,
                        size.height - inset - 108.dp.roundToPx(),
                        size.width - inset,
                        size.height - inset,
                    )
                val corner = CornerRadius(2.dp.toPx())
                val outline =
                    Path().apply {
                        addRoundRect(RoundRect(panel, bottomLeft = corner, bottomRight = corner))
                    }
                val scrim = if (dark) Color.Black else Color.White
                val ink = if (dark) Color.White else Color.Black
                val shading =
                    Brush.verticalGradient(
                        0f to scrim.copy(alpha = 0f),
                        .35f to scrim.copy(alpha = .55f),
                        1f to scrim.copy(alpha = .85f),
                        startY = panel.top,
                        endY = panel.bottom,
                    )
                val limits =
                    Constraints(
                        maxWidth = (panel.width - 2 * pad).roundToInt().coerceAtLeast(0),
                        maxHeight = (panel.height - 2 * pad).roundToInt().coerceAtLeast(0),
                    )
                val title =
                    print.measure(
                        book.title,
                        style =
                            TextStyle(
                                fontSize = 19.sp,
                                lineHeight = 21.85.sp,
                                fontWeight = FontWeight.Black,
                                color = ink.copy(alpha = if (dark) .95f else .9f),
                            ),
                        overflow = TextOverflow.Ellipsis,
                        maxLines = 3,
                        constraints = limits,
                    )
                fun caption(text: String, alpha: Float, available: Int) =
                    if (text.isEmpty() || available <= 0) null
                    else
                        print.measure(
                            text,
                            style = TextStyle(fontSize = 9.sp, color = ink.copy(alpha = alpha)),
                            overflow = TextOverflow.Ellipsis,
                            maxLines = 1,
                            constraints = limits.copy(maxHeight = available),
                        )
                val remaining = limits.maxHeight - title.size.height
                val author = caption(book.author, if (dark) .6f else .5f, remaining)
                val date =
                    caption(
                        book.date,
                        if (dark) .4f else .35f,
                        remaining - (author?.size?.height ?: 0),
                    )
                fun start(width: Int) =
                    if (layoutDirection == LayoutDirection.Rtl) panel.right - pad - width
                    else panel.left + pad
                val bottom = panel.bottom - pad
                val dateTop = bottom - (date?.size?.height ?: 0)
                onDrawBehind {
                    if (pixels != null)
                        drawImage(
                            pixels,
                            dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
                            filterQuality = FilterQuality.None,
                        )
                    clipPath(outline) {
                        drawRect(shading, panel.topLeft, panel.size)
                        drawText(title, topLeft = Offset(start(title.size.width), panel.top + pad))
                        if (author != null)
                            drawText(
                                author,
                                topLeft =
                                    Offset(start(author.size.width), dateTop - author.size.height),
                            )
                        if (date != null)
                            drawText(date, topLeft = Offset(start(date.size.width), dateTop))
                    }
                }
            }
    )
}

@Composable
internal fun CatalogueShelf(
    title: String,
    books: List<ShelfBook>,
    dark: Boolean,
    canPage: Boolean,
    onAction: (String, String) -> Unit,
) {
    val print = rememberTextMeasurer()
    val state = rememberLazyListState()
    val action by rememberUpdatedState(onAction)
    val lastId = books.lastOrNull()?.id
    var requested by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state, lastId, canPage) {
        if (!canPage || lastId == null || lastId == requested) return@LaunchedEffect
        snapshotFlow {
                val layout = state.layoutInfo
                val last = layout.visibleItemsInfo.lastOrNull() ?: return@snapshotFlow false
                val remaining =
                    (layout.totalItemsCount - last.index - 1) * last.size +
                        (last.offset + last.size - layout.viewportEndOffset)
                remaining <= (layout.viewportEndOffset - layout.viewportStartOffset) / 2
            }
            .distinctUntilChanged()
            .collect { near ->
                if (near && requested != lastId) {
                    requested = lastId
                    action("more", "")
                }
            }
    }
    SkillShelf(
        title,
        viewport = {
            LazyRow(
                Modifier.fillMaxWidth().height(199.dp),
                state = state,
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(books, key = { it.id }) { book ->
                    SkillBook(
                        110.0,
                        book.installed,
                        book.actionLabel,
                        cover = { BookFace(book, dark, print) { action("open", book.id) } },
                        onInstall = { if (!book.installed) action("install", book.id) },
                    )
                }
            }
        },
    )
}

internal data class ShelfSection(
    val key: String,
    val title: String,
    val books: List<ShelfBook>,
    val paginated: Boolean,
)

internal class SkillShelfView(private val react: ThemedReactContext) : AbstractComposeView(react) {
    var sections by mutableStateOf(emptyList<ShelfSection>())
    var dark by mutableStateOf(false)
    var theme by mutableStateOf<Map<String, Long>?>(null)
    // Fabric measures the host, while Compose owns the recycled book children. Reuse the
    // measured bounds when Compose invalidates layout after attachment or a data change.
    private var scheduled = false
    private val layoutChildren = Runnable {
        scheduled = false
        if (isAttachedToWindow && width > 0 && height > 0) {
            measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
            layout(left, top, right, bottom)
        }
    }

    override fun requestLayout() {
        super.requestLayout()
        if (isAttachedToWindow && !scheduled) {
            scheduled = true
            postOnAnimation(layoutChildren)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(layoutChildren)
        scheduled = false
        super.onDetachedFromWindow()
    }

    private val intent = { action: String, target: String ->
        UIManagerHelper.getEventDispatcherForReactTag(react, id)
            ?.dispatchEvent(ShelfEvent(UIManagerHelper.getSurfaceId(this), id, action, target))
        Unit
    }

    @Composable
    override fun Content() {
        val density = LocalDensity.current.density
        // The fixed-size art is shared by every cell. The heading has intrinsic size when its
        // translated label wraps or Android scales type. Report a change once to Fabric.
        Box(
            Modifier.wrapContentHeight(align = Alignment.Top, unbounded = true).onSizeChanged { size
                ->
                val heightDp = size.height / density
                UIManagerHelper.getEventDispatcherForReactTag(react, id)
                    ?.dispatchEvent(
                        ShelfEvent(
                            UIManagerHelper.getSurfaceId(this),
                            id,
                            "measure",
                            measuredHeight = heightDp.toDouble(),
                        )
                    )
            }
        ) {
            BloomThemeProvider(dark = dark, colors = theme) {
                Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    sections.forEach { section ->
                        key(section.key) {
                            CatalogueShelf(
                                section.title,
                                section.books,
                                dark,
                                section.paginated,
                                intent,
                            )
                        }
                    }
                }
            }
        }
    }
}

internal class SkillShelfManager : SimpleViewManager<SkillShelfView>() {
    override fun getName() = "GemiesSkillCatalogue"

    override fun createViewInstance(context: ThemedReactContext) = SkillShelfView(context)

    @ReactProp(name = "dark")
    fun setDark(view: SkillShelfView, dark: Boolean) {
        view.dark = dark
    }

    @ReactProp(name = "themeColors")
    fun setTheme(view: SkillShelfView, value: String?) {
        view.theme = parseThemeColors(value)
    }

    @ReactProp(name = "sections")
    fun setSections(view: SkillShelfView, items: ReadableArray?) {
        view.sections = buildList {
            for (index in 0 until (items?.size() ?: 0)) {
                val section = items?.getMap(index) ?: continue
                add(
                    ShelfSection(
                        section.getString("key") ?: continue,
                        section.getString("title").orEmpty(),
                        decodeBooks(section.getArray("books")),
                        section.getBoolean("paginated"),
                    )
                )
            }
        }
    }

    private fun decodeBooks(items: ReadableArray?): List<ShelfBook> = buildList {
        if (items == null) return@buildList
        for (i in 0 until items.size()) {
            val row = items.getMap(i) ?: continue
            add(
                ShelfBook(
                    row.getString("id") ?: continue,
                    row.getString("title").orEmpty(),
                    row.getString("author").orEmpty(),
                    row.getString("date").orEmpty(),
                    row.getString("texture").orEmpty(),
                    row.getBoolean("installed"),
                    row.getString("actionLabel").orEmpty(),
                )
            )
        }
    }

    override fun getExportedCustomDirectEventTypeConstants() =
        mutableMapOf<String, Any>("topShelfAction" to mapOf("registrationName" to "onShelfAction"))
}
