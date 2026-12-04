package ai.gemies.bloom

import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import bloom.gemies.exchangepresentation.ExchangeRow
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import so.oxy.bloom.AvatarLoop
import so.oxy.bloom.AvatarLoopPainter
import so.oxy.bloom.AvatarLoops
import so.oxy.bloom.AvatarSurface
import so.oxy.bloom.ui.BloomThemeProvider
import so.oxy.bloom.ui.parseThemeColors

private class ExchangeEvent(surface: Int, viewId: Int, private val data: WritableMap) :
    Event<ExchangeEvent>(surface, viewId) {
    override fun getEventName() = "topExchangeIntent"

    override fun getEventData() = data

    override fun canCoalesce() = false
}

/** A viewport owns its visible portraits. The common Bloom cache stores the full resting loops. */
private class Portrait(val key: String, val moving: Boolean) {
    var still by mutableStateOf<AvatarLoop?>(null)
    var loop by mutableStateOf<AvatarLoop?>(null)
    var requested = false
    val epoch = System.nanoTime()
    var viewers = 0
}

internal class ExchangeHost(private val react: ThemedReactContext) : GemieComposeHost(react) {
    var suppliedRows by mutableStateOf<ReadableArray?>(null)
    var selected by mutableStateOf(emptySet<String>())
    var labels by mutableStateOf(ExchangeLabels("", "", "", ""))
    var oldestPageKey by mutableStateOf<String?>(null)
    var handlesMessageMenu by mutableStateOf(false)
    var canOpenAuthor by mutableStateOf(false)
    var still by mutableStateOf(false)
    var dark by mutableStateOf(false)
    var colors by mutableStateOf<Map<String, Long>?>(null)
    var initial: ReadingPosition? = null
    private var portraits by mutableStateOf(emptyMap<String, Portrait>())

    private fun emit(
        name: String,
        id: String = "",
        position: ReadingPosition? = null,
        anchor: ExchangeMenuAnchor? = null,
    ) {
        if (!react.hasActiveReactInstance()) return
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(react, this.id) ?: return
        val data =
            Arguments.createMap().apply {
                putString("name", name)
                putString("id", id)
                anchor?.let {
                    putMap(
                        "anchor",
                        Arguments.createMap().apply {
                            putDouble("x", it.button.left.toDouble())
                            putDouble("y", it.button.top.toDouble())
                            putDouble("width", it.button.width.toDouble())
                            putDouble("height", it.button.height.toDouble())
                            putDouble("above", it.above.toDouble())
                            putDouble("below", it.below.toDouble())
                        },
                    )
                }
                position?.let {
                    putInt("offset", it.offset)
                    putBoolean("atEnd", it.atEnd)
                }
            }
        dispatcher.dispatchEvent(ExchangeEvent(UIManagerHelper.getSurfaceId(this), this.id, data))
    }

    fun setPortraits(value: ReadableMap?) {
        val known = portraits.values.associateBy { it.key }
        val result = mutableMapOf<String, Portrait>()
        val keys = value?.keySetIterator()
        while (keys?.hasNextKey() == true) {
            val id = keys.nextKey()
            val data = value.getMap(id) ?: continue
            val key = data.getString("key") ?: continue
            val portrait =
                known[key]
                    ?: result.values.firstOrNull { it.key == key }
                    ?: Portrait(key, data.getBoolean("canLoop")).also { entry ->
                        val frame = data.getMap("firstFrame")
                        if (frame != null)
                            AvatarLoops.prepareFrame(AvatarSurface.tracksOf(frame)) { loaded ->
                                if (loaded == null) emit("unsupported") else entry.still = loaded
                            }
                    }
            result[id] = portrait
        }
        portraits = result
    }

    fun acceptLoop(value: ReadableMap?) {
        val key = value?.getString("key") ?: return
        val entry = portraits.values.firstOrNull { it.key == key } ?: return
        val tracks = value.getMap("tracks")
        if (tracks == null) {
            emit("unsupported")
            return
        }
        AvatarLoops.put(context, key, AvatarSurface.tracksOf(tracks)) { loaded ->
            if (loaded == null) emit("unsupported") else entry.loop = loaded
        }
    }

    @Composable
    private fun PortraitArt(entry: Portrait?) {
        if (entry == null) return
        if (!still && entry.moving)
            LaunchedEffect(entry) {
                if (!entry.requested && entry.loop == null) {
                    entry.requested = true
                    AvatarLoops.get(context, entry.key) { cached ->
                        if (cached != null) entry.loop = cached
                        else if (isAttachedToWindow && entry.requested) emit("needLoop", entry.key)
                    }
                }
            }
        DisposableEffect(entry, still) {
            entry.viewers++
            onDispose {
                entry.viewers--
                Handler(Looper.getMainLooper()).post {
                    if (entry.viewers == 0 && entry.requested && entry.loop == null) {
                        entry.requested = false
                        emit("cancelLoop", entry.key)
                    }
                }
            }
        }
        val active = if (still) null else entry.loop
        val displayed = active ?: entry.still ?: return
        val density = LocalDensity.current.density
        val painter = remember(density) { AvatarLoopPainter(density) }
        var frame by remember(displayed) { mutableIntStateOf(0) }
        if (active != null)
            LaunchedEffect(active) {
                while (true) withFrameNanos { now ->
                    frame = active.index(((now - entry.epoch).coerceAtLeast(0L)) / 1e9)
                }
            }
        Canvas(Modifier.size(20.dp)) {
            drawIntoCanvas {
                painter.draw(it.nativeCanvas, displayed, frame, size.width, size.height)
            }
        }
    }

    @Composable
    override fun Content() {
        val input = suppliedRows
        val rows by
            produceState(emptyList<ExchangeRow>(), input) {
                if (input == null) return@produceState
                value =
                    withContext(Dispatchers.Default) {
                        List(input.size()) { index ->
                            if (index % 32 == 0) ensureActive()
                            val item = requireNotNull(input.getMap(index))
                            ExchangeRow(
                                requireNotNull(item.getString("id")),
                                requireNotNull(item.getString("text")),
                                item.getString("day").orEmpty(),
                                item.getString("author").orEmpty(),
                                item.getString("authorId").orEmpty(),
                                item.getBoolean("mine"),
                                item.getBoolean("continues"),
                                item.getBoolean("canCopy"),
                                item.getString("quote").orEmpty(),
                                item.getString("quoteId").orEmpty(),
                            )
                        }
                    }
            }
        // Parsing the first frame of a newly paged author must not tear down the
        // previous LazyListState or temporarily replace an existing portrait.
        val pendingAuthors = portraits
        val lastReady = remember { arrayOfNulls<Pair<List<ExchangeRow>, Map<String, Portrait>>>(1) }
        val names =
            remember(rows) { rows.mapNotNull { it.authorId.takeIf(String::isNotEmpty) }.toSet() }
        val ready = names.all { pendingAuthors[it]?.still != null }
        val display = if (ready) rows to pendingAuthors else lastReady[0] ?: return
        if (ready) SideEffect { lastReady[0] = display }
        BloomThemeProvider(dark = dark, colors = colors) {
            ExchangeViewport(
                display.first,
                selected,
                labels,
                initial,
                canOpenAuthor,
                onAuthor = { emit("author", it) },
                onCopy = { emit("copy", it) },
                onSelect = { emit("select", it) },
                onPosition = { emit("position", it.id, it) },
                avatar = { PortraitArt(display.second[it]) },
                modifier = Modifier.fillMaxSize(),
                oldestPageKey = oldestPageKey,
                onOlder = { emit("older", it) },
                onActions =
                    if (handlesMessageMenu) { id, anchor -> emit("actions", id, anchor = anchor) }
                    else null,
            )
        }
    }
}

internal class ExchangeHostManager : SimpleViewManager<ExchangeHost>() {
    companion object {
        const val NAME = "GemiesExchangeViewport"
    }

    override fun getName() = NAME

    override fun createViewInstance(react: ThemedReactContext) = ExchangeHost(react)

    override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
        mutableMapOf("topExchangeIntent" to mapOf("registrationName" to "onExchangeIntent"))

    override fun getExportedViewConstants(): MutableMap<String, Any> =
        mutableMapOf("anchoredMenuVersion" to 1)

    @ReactProp(name = "handlesMessageMenu")
    fun handlesMessageMenu(view: ExchangeHost, enabled: Boolean) {
        view.handlesMessageMenu = enabled
    }

    @ReactProp(name = "rows")
    fun rows(view: ExchangeHost, value: ReadableArray?) {
        view.suppliedRows = value
    }

    @ReactProp(name = "portraits")
    fun portraits(view: ExchangeHost, value: ReadableMap?) = view.setPortraits(value)

    override fun getCommandsMap() = mapOf("registerAvatarLoop" to 1)

    @Deprecated("Fabric dispatches named commands")
    override fun receiveCommand(root: ExchangeHost, commandId: Int, args: ReadableArray?) {
        if (commandId == 1) root.acceptLoop(args?.getMap(0))
        else super.receiveCommand(root, commandId, args)
    }

    override fun receiveCommand(root: ExchangeHost, commandId: String, args: ReadableArray?) {
        if (commandId == "registerAvatarLoop" || commandId == "1") root.acceptLoop(args?.getMap(0))
        else super.receiveCommand(root, commandId, args)
    }

    @ReactProp(name = "selectedIds")
    fun selected(view: ExchangeHost, value: ReadableArray?) {
        view.selected =
            value
                ?.let { List(it.size()) { index -> it.getString(index).orEmpty() }.toSet() }
                .orEmpty()
    }

    @ReactProp(name = "labels")
    fun labels(view: ExchangeHost, value: ReadableMap?) {
        if (value != null)
            view.labels =
                ExchangeLabels(
                    value.getString("actions").orEmpty(),
                    value.getString("copy").orEmpty(),
                    value.getString("select").orEmpty(),
                    value.getString("preview").orEmpty(),
                )
    }

    @ReactProp(name = "oldestPageKey")
    fun oldestPageKey(view: ExchangeHost, value: String?) {
        view.oldestPageKey = value
    }

    @ReactProp(name = "canOpenAuthor")
    fun canOpenAuthor(view: ExchangeHost, value: Boolean) {
        view.canOpenAuthor = value
    }

    @ReactProp(name = "reducedMotion")
    fun reducedMotion(view: ExchangeHost, value: Boolean) {
        view.still = value
    }

    @ReactProp(name = "dark")
    fun dark(view: ExchangeHost, value: Boolean) {
        view.dark = value
    }

    @ReactProp(name = "themeColors")
    fun colors(view: ExchangeHost, value: String?) {
        view.colors = parseThemeColors(value)
    }

    @ReactProp(name = "initialPosition")
    fun initial(view: ExchangeHost, value: ReadableMap?) {
        view.initial =
            value?.getString("id")?.let { id ->
                ReadingPosition(id, value.getInt("offset"), value.getBoolean("atEnd"))
            }
    }
}
