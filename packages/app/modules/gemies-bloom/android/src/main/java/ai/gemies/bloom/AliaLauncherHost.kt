package ai.gemies.bloom

import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import bloom.gemies.aliacaption.AliaCaptionInk
import bloom.gemies.aliacaption.aliaPromptHold
import bloom.gemies.aliacaption.aliaPromptTravel
import bloom.gemies.alianativecontrol.AliaNativeControl
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import kotlin.math.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import so.oxy.bloom.ui.BloomThemeProvider
import so.oxy.bloom.ui.LocalBacking

private fun JSONObject.number(key: String, fallback: Double = 0.0) = optDouble(key, fallback)

private fun JSONObject.androidColor(key: String) = getLong(key).toInt()

internal data class AliaContent(
    val title: String,
    val action: String,
    val text: String,
    val id: String,
    val mode: String,
    val size: String,
    val compact: Boolean,
    val height: Double,
    val readingLimit: Double,
    val bleed: Double,
    val reduced: Boolean,
    val visible: Boolean,
    val disabled: Boolean,
    val departing: Boolean,
    val paced: Boolean,
    val dark: Boolean,
    val speaking: Boolean,
    val surface: Int,
    val foreground: Int,
    val primary: Int,
    val shade: Int,
    val highlight: Int,
) {
    companion object {
        fun read(raw: String): AliaContent =
            JSONObject(raw).run {
                AliaContent(
                    getString("title"),
                    getString("action"),
                    getString("text"),
                    getString("id"),
                    getString("mode"),
                    getString("size"),
                    optBoolean("compact"),
                    number("height", 36.0),
                    number("limit"),
                    number("bleed"),
                    optBoolean("reduced"),
                    optBoolean("visible"),
                    optBoolean("disabled"),
                    optBoolean("departing"),
                    optBoolean("paced"),
                    optBoolean("dark"),
                    optBoolean("speaking"),
                    androidColor("surface"),
                    androidColor("foreground"),
                    androidColor("primary"),
                    androidColor("shade"),
                    androidColor("highlight"),
                )
            }
    }
}

private fun Modifier.readingEdges(moving: Boolean, fadeDp: Float): Modifier {
    if (!moving) return this
    return graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
        .drawWithCache {
            val edge = (fadeDp.dp.toPx() / size.width.coerceAtLeast(1f)).coerceIn(0f, 0.125f)
            val mask =
                Brush.horizontalGradient(
                    0f to Color.Transparent,
                    edge to Color.White,
                    1f - edge to Color.White,
                    1f to Color.Transparent,
                )
            onDrawWithContent {
                drawContent()
                drawRect(mask, blendMode = BlendMode.DstIn)
            }
        }
}

internal class AliaLauncherHost(context: ThemedReactContext) : GemieComposeHost(context) {
    var content by mutableStateOf<AliaContent?>(null)
    var spectrum by mutableStateOf<AliaSpectrum?>(null)
    var level by mutableFloatStateOf(-1f)
    private var elapsed by mutableFloatStateOf(0f)

    private fun event(name: String, build: WritableMap.() -> Unit) =
        emit(name, Arguments.createMap().apply(build))

    @Composable
    override fun Content() {
        val caption = content ?: return
        val density = LocalDensity.current
        val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
        val offset = remember { Animatable(0f) }
        val opacity = remember { Animatable(1f) }
        val voice = caption.mode == "voice" || caption.mode == "voiceTitle"
        val title = caption.mode == "title" || caption.mode == "voiceTitle"
        var inkWidth by
            remember(caption.text, caption.size, caption.compact) { mutableDoubleStateOf(0.0) }
        // Read the clock only inside Canvas or the press callback. No composition or bridge work
        // takes place on a display frame.
        LaunchedEffect(caption.visible, caption.reduced, voice) {
            if (!caption.visible || caption.reduced) return@LaunchedEffect
            var last = 0L
            while (true) withFrameNanos { now ->
                if (last != 0L)
                    elapsed = (elapsed + (now - last) / 1_000_000f) % (if (voice) 4600f else 4400f)
                last = now
            }
        }
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val buttonWidth = (maxWidth.value.toDouble() - 2 * caption.bleed).coerceAtLeast(1.0)
            val buttonHeight = caption.height
            val readingWidth =
                if (caption.readingLimit > 0 && !title) caption.readingLimit else buttonWidth
            val buttonPadding =
                if (caption.compact) 8.0
                else
                    when (caption.size) {
                        "lg" -> 12.0
                        else -> 8.0
                    }
            // The title establishes the intrinsic width even before Fabric assigns the full box.
            Box(
                Modifier.wrapContentWidth(unbounded = true)
                    .graphicsLayer { alpha = 0f }
                    .clearAndSetSemantics {}
            ) {
                AliaCaptionInk(
                    caption.title,
                    caption.size,
                    caption.compact,
                    true,
                    Color(caption.foreground),
                    Modifier.onSizeChanged {
                        event("topAliaCompactSize") {
                            putDouble(
                                "compactWidth",
                                with(density) { it.width.toDp().value.toDouble() } +
                                    2 * buttonPadding,
                            )
                        }
                    },
                )
            }
            val stableWidth =
                if (caption.readingLimit > 0 && !title && inkWidth > 0)
                    min(
                        caption.readingLimit,
                        max(buttonHeight, inkWidth + 2 * max(6.0, round(buttonHeight * .22))),
                    )
                else readingWidth
            CaptionPlayback(
                caption,
                inkWidth,
                buttonWidth,
                stableWidth,
                rtl,
                voice,
                title,
                offset,
                opacity,
            ) { name ->
                event(name) {
                    putString("id", caption.id)
                    putString("text", caption.text)
                }
            }
            val colorField = spectrum
            val widthPx = with(density) { buttonWidth.dp.toPx() }
            val heightPx = with(density) { buttonHeight.dp.toPx() }
            val spectrumPaint =
                remember(colorField, voice) {
                    if (voice || colorField == null) null else AliaSpectrumPaint(colorField)
                }
            val voicePaint =
                remember(
                    widthPx,
                    heightPx,
                    caption.shade,
                    caption.primary,
                    caption.highlight,
                    caption.dark,
                    voice,
                ) {
                    if (voice)
                        AliaVoicePaint(
                            widthPx,
                            heightPx,
                            caption.shade,
                            caption.primary,
                            caption.highlight,
                            caption.dark,
                        )
                    else null
                }
            fun voicePhase() = 2f * PI.toFloat() * elapsed / 4600f
            fun breath(phase: Float) = if (caption.reduced) 0f else (1f - cos(phase)) / 2f
            fun voiceLevel(phase: Float): Float {
                if (caption.reduced) return 0f
                if (level >= 0f) return sqrt(level.coerceIn(0f, 1f))
                if (!caption.speaking) return 0f
                return .48f + .22f * sin(phase * 4) + .15f * sin(phase * 7)
            }
            val outline =
                remember(widthPx, heightPx) {
                    android.graphics.Path().apply {
                        addRoundRect(
                            0f,
                            0f,
                            widthPx,
                            heightPx,
                            heightPx / 2f,
                            heightPx / 2f,
                            android.graphics.Path.Direction.CW,
                        )
                    }
                }
            val recording =
                remember(spectrumPaint, voicePaint, widthPx, heightPx, caption.bleed) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                        AliaLightRecording(
                            widthPx,
                            heightPx,
                            with(density) { caption.bleed.dp.toPx() },
                        )
                    else null
                }
            DisposableEffect(recording) {
                onDispose {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) recording?.release()
                }
            }
            val paintLight: @Composable (Boolean) -> Unit = { outside ->
                Canvas(
                    if (outside) Modifier.fillMaxSize()
                    else Modifier.requiredSize(buttonWidth.dp, buttonHeight.dp)
                ) {
                    val canvas = drawContext.canvas.nativeCanvas
                    canvas.save()
                    canvas.translate((size.width - widthPx) / 2, (size.height - heightPx) / 2)
                    if (outside) canvas.clipOutPath(outline) else canvas.clipPath(outline)
                    val time = if (caption.reduced) 4100f else elapsed
                    val phase = if (voicePaint != null) voicePhase() else 0f
                    val amplitude = if (voicePaint != null) voiceLevel(phase) else 0f
                    val paint: (android.graphics.Canvas) -> Unit = { target ->
                        if (voicePaint != null) voicePaint.draw(target, breath(phase), amplitude)
                        else spectrumPaint?.draw(target, widthPx, heightPx, time)
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && recording != null) {
                        recording.draw(canvas, time, amplitude, paint)
                    } else {
                        paint(canvas)
                    }
                    canvas.restore()
                }
            }
            BloomThemeProvider(dark = caption.dark) {
                CompositionLocalProvider(LocalBacking provides Color(caption.surface)) {
                    AliaNativeControl(
                        caption.action,
                        caption.size,
                        buttonWidth,
                        buttonHeight,
                        caption.disabled,
                        halo = { paintLight(true) },
                        light = { paintLight(false) },
                        caption = {
                            Box(
                                Modifier.requiredSize(buttonWidth.dp, buttonHeight.dp)
                                    .clip(CircleShape)
                                    .readingEdges(
                                        !title && !caption.reduced,
                                        round(buttonHeight * .075).toFloat(),
                                    )
                                    .clearAndSetSemantics {},
                                contentAlignment = Alignment.CenterStart,
                            ) {
                                val fitScale =
                                    if (caption.reduced && inkWidth > buttonWidth && inkWidth > 0)
                                        (buttonWidth / inkWidth).toFloat()
                                    else 1f
                                Box(
                                    Modifier.fillMaxWidth()
                                        .wrapContentWidth(AbsoluteAlignment.Left, unbounded = true)
                                        .graphicsLayer {
                                            translationX = offset.value * density.density
                                            alpha = if (inkWidth > 0) opacity.value else 0f
                                            scaleX = fitScale
                                            scaleY = fitScale
                                        }
                                ) {
                                    key(caption.id, caption.text, caption.size, caption.compact) {
                                        AliaCaptionInk(
                                            caption.text,
                                            caption.size,
                                            caption.compact,
                                            true,
                                            Color(caption.foreground),
                                            Modifier.onSizeChanged {
                                                inkWidth =
                                                    with(density) {
                                                        it.width.toDp().value.toDouble()
                                                    }
                                                event("topAliaSize") {
                                                    putString("id", caption.id)
                                                    putString("text", caption.text)
                                                    putDouble("natural", inkWidth)
                                                }
                                            },
                                        )
                                    }
                                }
                            }
                        },
                        onActivate = {
                            if (caption.disabled || !caption.visible) return@AliaNativeControl
                            val phase = voicePhase()
                            val location = IntArray(2)
                            getLocationInWindow(location)
                            val scale = resources.displayMetrics.density
                            event("topAliaPress") {
                                putMap(
                                    "bounds",
                                    Arguments.createMap().apply {
                                        putDouble(
                                            "x",
                                            (location[0] +
                                                (this@AliaLauncherHost.width - widthPx) / 2) /
                                                scale.toDouble(),
                                        )
                                        putDouble(
                                            "y",
                                            (location[1] +
                                                (this@AliaLauncherHost.height - heightPx) / 2) /
                                                scale.toDouble(),
                                        )
                                        putDouble("width", buttonWidth)
                                        putDouble("height", buttonHeight)
                                    },
                                )
                                putString("id", caption.id)
                                putString("text", caption.text)
                                putDouble("offset", offset.value.toDouble())
                                putDouble("opacity", opacity.value.toDouble())
                                putDouble("frame", if (caption.reduced) 82.0 else elapsed / 50.0)
                                putDouble("breath", breath(phase).toDouble())
                                putDouble("voice", voiceLevel(phase).toDouble())
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun CaptionPlayback(
    caption: AliaContent,
    inkWidth: Double,
    buttonWidth: Double,
    stableWidth: Double,
    rtl: Boolean,
    voice: Boolean,
    title: Boolean,
    offset: Animatable<Float, AnimationVector1D>,
    opacity: Animatable<Float, AnimationVector1D>,
    onCompleted: (String) -> Unit,
) {
    val report by rememberUpdatedState(onCompleted)
    val buttonHeight = caption.height
    var previousPhrase by remember { mutableStateOf("") }
    LaunchedEffect(
        caption.id,
        caption.text,
        inkWidth,
        stableWidth,
        caption.visible,
        caption.reduced,
        caption.departing,
        caption.paced,
    ) {
        if (!caption.visible || inkWidth <= 0) return@LaunchedEffect
        val changedPhrase = previousPhrase != caption.id
        val previousId = previousPhrase
        previousPhrase = caption.id
        if (caption.departing && !caption.reduced) {
            launch { opacity.animateTo(.25f, tween(140, easing = FastOutSlowInEasing)) }
            offset.animateTo(
                offset.value - (buttonWidth * .55).toFloat(),
                tween(140, easing = FastOutSlowInEasing),
            )
            report("topAliaHandoff")
            return@LaunchedEffect
        }
        opacity.snapTo(1f)
        val route = aliaPromptTravel(stableWidth, inkWidth, buttonHeight, false, rtl)
        if (title) {
            offset.snapTo(((buttonWidth - inkWidth) / 2).toFloat())
            return@LaunchedEffect
        }
        if (caption.reduced) {
            offset.snapTo(((stableWidth - inkWidth) / 2).toFloat())
            if (caption.departing) {
                report("topAliaHandoff")
                return@LaunchedEffect
            }
            delay(
                if (voice) (780 + min(650, caption.text.length * 28)).toLong()
                else aliaPromptHold(caption.text.length.toLong())
            )
        } else if (!voice) {
            if (changedPhrase) offset.snapTo(route.start.toFloat())
            if (route.fits) {
                offset.snapTo(route.start.toFloat())
                delay(aliaPromptHold(caption.text.length.toLong()))
            } else {
                if (changedPhrase) delay(route.leadingHold.toLong())
                val distance = abs(route.end - offset.value)
                offset.animateTo(
                    route.end.toFloat(),
                    tween(
                        max(1, (1000 * distance / route.speed).roundToInt()),
                        easing = LinearEasing,
                    ),
                )
                delay(route.trailingHold.toLong())
            }
        } else {
            val inset = min(stableWidth / 6, max(4.0, round(buttonHeight * .19)))
            val landing =
                if (inkWidth <= stableWidth) (stableWidth - inkWidth) / 2
                else if (rtl) stableWidth - inkWidth - inset else inset
            val tail =
                if (inkWidth <= stableWidth) landing
                else if (rtl) inset else stableWidth - inkWidth - inset
            if (changedPhrase) {
                val entering =
                    if (previousId.isEmpty()) buttonWidth else buttonWidth - buttonHeight * .33
                offset.snapTo((if (rtl) -inkWidth + inset else entering).toFloat())
                offset.animateTo(landing.toFloat(), tween(180, easing = FastOutSlowInEasing))
                delay(420)
            }
            if (abs(offset.value - tail) > .5) {
                val startOffset = offset.value
                val stopCount =
                    if (caption.paced)
                        ceil(abs(startOffset - tail) / max(1.0, (stableWidth - 2 * inset) * .72))
                            .toInt()
                            .coerceIn(1, 16)
                    else 1
                for (step in 1..stopCount) {
                    val stopOffset = startOffset + (tail - startOffset) * step / stopCount
                    val rate = buttonHeight * (if (caption.paced) 3.65 else 1.72)
                    offset.animateTo(
                        stopOffset.toFloat(),
                        tween(
                            max(24, (1000 * abs(offset.value - stopOffset) / rate).roundToInt()),
                            easing = if (caption.paced) FastOutSlowInEasing else LinearEasing,
                        ),
                    )
                    if (step < stopCount) delay(720)
                }
            }
            delay((550 + min(540, caption.text.length * 16)).toLong())
        }
        report("topAliaRead")
    }
}

internal class GemieAliaLauncherManager : SimpleViewManager<AliaLauncherHost>() {
    companion object {
        const val NAME = "GemieAliaLauncher"
    }

    override fun getName() = NAME

    override fun createViewInstance(context: ThemedReactContext) = AliaLauncherHost(context)

    override fun getExportedCustomDirectEventTypeConstants() =
        listOf("CompactSize", "Size", "Handoff", "Read", "Press").associate {
            "topAlia$it" to mapOf("registrationName" to "onAlia$it")
        }

    @ReactProp(name = "content")
    fun content(view: AliaLauncherHost, raw: String?) {
        view.content = raw?.let(AliaContent::read)
    }

    @ReactProp(name = "level", defaultFloat = -1f)
    fun level(view: AliaLauncherHost, level: Float) {
        view.level = level
    }

    @ReactProp(name = "spectrum")
    fun spectrum(view: AliaLauncherHost, raw: String?) {
        view.spectrum = raw?.let(::readAliaSpectrum)
    }
}
