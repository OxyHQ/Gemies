// The Kotlin of `extern native "AliaLauncherPaint"` (modules/AliaLauncherPaint/AliaLauncherPaint.bloom): the launcher's reading line and
// Alia's voice light, painted inside the Bloom button that owns the press, the glass and the spectrum (`AskAlia`).
//
// Ported from the SDK's React Native host (`AliaLauncherHost.kt`, `AliaLightCanvas.kt`, in packages/app/modules/gemies-bloom
// before the Expo app was deleted): the caption's playback (its routes, holds and hand-off, the edge fade of a moving line)
// and `AliaVoicePaint` are the same numbers. What that host also did is Bloom's now: the spectrum round the edge
// (`.aliaLight()`, Bloom's `AliaLight.kt`), the glass control and its press, the sizes the JavaScript side measured (this
// line measures its own ink), and the press snapshot the React sheet morphed from.
//
// `so.oxy.bloom.std` is where `bloom-native` resolves an `extern native` function it calls by its bare name.
package so.oxy.bloom.std

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import so.oxy.bloom.ui.Colors
import so.oxy.bloom.ui.Font
import so.oxy.bloom.ui.LocalDark
import so.oxy.bloom.ui.Text

/** The launcher's height at each button size, in points: the speeds and insets of the reading are measured in it. */
private fun launcherHeight(size: String): Double =
  when (size) {
    "xs" -> 28.0
    "sm" -> 32.0
    "lg" -> 44.0
    else -> 36.0
  }

/** The SDK's `AliaCaptionInk`: caption-1 semibold at xs, body medium at sm and md, headline medium at lg. */
private fun inkFont(size: String) =
  when (size) {
    "xs" -> Font.caption1Semibold
    "lg" -> Font.headlineMedium
    else -> Font.bodyMedium
  }

/** `aliaPromptHold` of `AliaCaption.bloom`: how long a phrase that fits rests, by its length. */
private fun promptHold(characters: Int): Long = (2300 + min(1600, characters * 35)).toLong()

/** `aliaPromptTravel` of `AliaCaption.bloom`: where a phrase starts and ends in its window, and how fast it goes. */
private class PromptRoute(val fits: Boolean, val start: Double, val end: Double, val speed: Double)

private fun promptTravel(viewport: Double, natural: Double, height: Double, rtl: Boolean): PromptRoute {
  val inset = min(viewport / 5.0, max(4.0, round(height * 0.14)))
  val fits = natural <= viewport - 2.0 * inset
  val center = (viewport - natural) / 2.0
  val left = if (fits) center else viewport - inset - natural
  val right = if (fits) center else inset
  return PromptRoute(fits, if (rtl) left else right, if (rtl) right else left, max(38.0, height * 2.0))
}

/** A moving line fades out at both edges of its window, so a word never ends on a hard cut. */
private fun Modifier.readingEdges(moving: Boolean, fadeDp: Float): Modifier {
  if (!moving) return this
  return graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
    .drawWithCache {
      val edge = (fadeDp.dp.toPx() / size.width.coerceAtLeast(1f)).coerceIn(0f, 0.125f)
      val mask =
        Brush.horizontalGradient(0f to Color.Transparent, edge to Color.White, 1f - edge to Color.White, 1f to Color.Transparent)
      onDrawWithContent {
        drawContent()
        drawRect(mask, blendMode = BlendMode.DstIn)
      }
    }
}

@Composable
internal fun aliaCaption(
  title: String,
  text: String,
  phrase: String,
  mode: String,
  size: String,
  readingLimit: Double,
  departing: Boolean,
  paced: Boolean,
  onRead: (() -> Unit)?,
  onHandoff: (() -> Unit)?,
) {
  val density = LocalDensity.current
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val reduced = !ValueAnimator.areAnimatorsEnabled()
  val height = launcherHeight(size)
  val voice = mode == "voice" || mode == "voiceTitle"
  val showsTitle = mode == "title" || mode == "voiceTitle"
  val shown = if (showsTitle) title else text
  val font = inkFont(size)
  val offset = remember { Animatable(0f) }
  val opacity = remember { Animatable(1f) }
  // The widths the layout measured (in points): the title's sets the window at rest, the phrase's the window it reads in.
  var titleWidth by remember(title, size) { mutableDoubleStateOf(0.0) }
  var inkWidth by remember(shown, size) { mutableDoubleStateOf(0.0) }
  val inset = max(6.0, round(height * 0.22))
  val viewport =
    if (showsTitle || readingLimit <= 0.0 || inkWidth <= 0.0) titleWidth
    else min(readingLimit, max(height, inkWidth + 2.0 * inset))
  CaptionPlayback(
    phrase = if (showsTitle) "title" else phrase,
    text = shown,
    inkWidth = inkWidth,
    viewport = viewport,
    height = height,
    rtl = rtl,
    voice = voice,
    showsTitle = showsTitle,
    reduced = reduced,
    departing = departing,
    paced = paced,
    offset = offset,
    opacity = opacity,
    onRead = onRead,
    onHandoff = onHandoff,
  )
  val moving = !showsTitle && !reduced
  Layout(
    content = {
      // The title is measured, never drawn: it is the line's width at rest.
      Text(title, font = font, lines = 1L)
      key(phrase, shown, size) { Text(shown, font = font, lines = 1L) }
    },
    modifier =
      (if (reduced) Modifier else Modifier.animateContentSize(tween(220, easing = FastOutSlowInEasing)))
        .clipToBounds()
        .readingEdges(moving, round(height * 0.075).toFloat())
        .clearAndSetSemantics {},
  ) { measurables, constraints ->
    val loose = Constraints()
    val titlePlaced = measurables[0].measure(loose)
    val ink = measurables[1].measure(loose)
    val measuredTitle = titlePlaced.width / density.density.toDouble()
    val measuredInk = ink.width / density.density.toDouble()
    if (measuredTitle != titleWidth) titleWidth = measuredTitle
    if (measuredInk != inkWidth) inkWidth = measuredInk
    val window =
      if (showsTitle || readingLimit <= 0.0) measuredTitle
      else min(readingLimit, max(height, measuredInk + 2.0 * inset))
    val width = (window * density.density).roundToInt().coerceIn(constraints.minWidth, max(constraints.minWidth, constraints.maxWidth))
    val lineHeight = max(titlePlaced.height, ink.height).coerceIn(constraints.minHeight, max(constraints.minHeight, constraints.maxHeight))
    layout(width, lineHeight) {
      // A reduced reading that does not fit is scaled to fit, as the host did.
      val fit = if (reduced && measuredInk > window && measuredInk > 0.0) (window / measuredInk).toFloat() else 1f
      ink.placeWithLayer(0, (lineHeight - ink.height) / 2) {
        translationX = offset.value * density.density
        alpha = if (measuredInk > 0.0) opacity.value else 0f
        scaleX = fit
        scaleY = fit
        transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f)
      }
    }
  }
}

/**
 * The line's playback, `AliaLauncherHost.kt`'s `CaptionPlayback`: a title rests centred; a suggestion rests on its first
 * words, travels to its last at the height's pace and holds; a voice caption comes in from the trailing edge and follows
 * the words as they grow (in steps when `paced`); a departing line slides out and hands the button over.
 */
@Composable
private fun CaptionPlayback(
  phrase: String,
  text: String,
  inkWidth: Double,
  viewport: Double,
  height: Double,
  rtl: Boolean,
  voice: Boolean,
  showsTitle: Boolean,
  reduced: Boolean,
  departing: Boolean,
  paced: Boolean,
  offset: Animatable<Float, AnimationVector1D>,
  opacity: Animatable<Float, AnimationVector1D>,
  onRead: (() -> Unit)?,
  onHandoff: (() -> Unit)?,
) {
  val read by rememberUpdatedState(onRead)
  val handoff by rememberUpdatedState(onHandoff)
  var previousPhrase by remember { mutableStateOf("") }
  LaunchedEffect(phrase, text, inkWidth, viewport, reduced, departing, paced) {
    if (inkWidth <= 0.0 || viewport <= 0.0) return@LaunchedEffect
    val changedPhrase = previousPhrase != phrase
    val previousId = previousPhrase
    previousPhrase = phrase
    if (departing && !reduced) {
      launch { opacity.animateTo(0.25f, tween(140, easing = FastOutSlowInEasing)) }
      offset.animateTo(offset.value - (viewport * 0.55).toFloat(), tween(140, easing = FastOutSlowInEasing))
      handoff?.invoke()
      return@LaunchedEffect
    }
    opacity.snapTo(1f)
    if (showsTitle) {
      offset.snapTo(((viewport - inkWidth) / 2.0).toFloat())
      return@LaunchedEffect
    }
    val route = promptTravel(viewport, inkWidth, height, rtl)
    if (reduced) {
      offset.snapTo(((viewport - inkWidth) / 2.0).toFloat())
      if (departing) {
        handoff?.invoke()
        return@LaunchedEffect
      }
      delay(if (voice) (780 + min(650, text.length * 28)).toLong() else promptHold(text.length))
    } else if (!voice) {
      if (changedPhrase) offset.snapTo(route.start.toFloat())
      if (route.fits) {
        offset.snapTo(route.start.toFloat())
        delay(promptHold(text.length))
      } else {
        if (changedPhrase) delay(1300)
        val distance = abs(route.end - offset.value)
        offset.animateTo(
          route.end.toFloat(),
          tween(max(1, (1000 * distance / route.speed).roundToInt()), easing = LinearEasing),
        )
        delay(1100)
      }
    } else {
      val edge = min(viewport / 6.0, max(4.0, round(height * 0.19)))
      val landing =
        if (inkWidth <= viewport) (viewport - inkWidth) / 2.0
        else if (rtl) viewport - inkWidth - edge else edge
      val tail =
        if (inkWidth <= viewport) landing
        else if (rtl) edge else viewport - inkWidth - edge
      if (changedPhrase) {
        val entering = if (previousId.isEmpty()) viewport else viewport - height * 0.33
        offset.snapTo((if (rtl) -inkWidth + edge else entering).toFloat())
        offset.animateTo(landing.toFloat(), tween(180, easing = FastOutSlowInEasing))
        delay(420)
      }
      if (abs(offset.value - tail) > 0.5) {
        val startOffset = offset.value
        val stops =
          if (paced) ceil(abs(startOffset - tail) / max(1.0, (viewport - 2.0 * edge) * 0.72)).toInt().coerceIn(1, 16)
          else 1
        for (step in 1..stops) {
          val stop = startOffset + (tail - startOffset) * step / stops
          val rate = height * (if (paced) 3.65 else 1.72)
          offset.animateTo(
            stop.toFloat(),
            tween(
              max(24, (1000 * abs(offset.value - stop) / rate).roundToInt()),
              easing = if (paced) FastOutSlowInEasing else LinearEasing,
            ),
          )
          if (step < stops) delay(720)
        }
      }
      delay((550 + min(540, text.length * 16)).toLong())
    }
    read?.invoke()
  }
}

@Composable
internal fun aliaVoiceLight(level: Double, speaking: Boolean, speaker: String) {
  val reduced = !ValueAnimator.areAnimatorsEnabled()
  val dark = LocalDark.current
  val accent = if (speaker == "user") Colors.tertiary else Colors.primary
  // `aliaVoicePalette` of the SDK: the body in the accent's shade, the crest in its highlight.
  val shade = lerp(accent, Color.Black, if (dark) 0.28f else 0.15f).toArgb()
  val primary = accent.toArgb()
  val highlight = lerp(accent, Color.White, if (dark) 0.31f else 0.22f).toArgb()
  var elapsed by remember { mutableFloatStateOf(0f) }
  // The clock is read only in the draw phase: nothing is recomposed on a display frame.
  LaunchedEffect(reduced) {
    if (reduced) return@LaunchedEffect
    var last = 0L
    while (true) withFrameNanos { now ->
      if (last != 0L) elapsed = (elapsed + (now - last) / 1_000_000f) % 4600f
      last = now
    }
  }
  val currentLevel by rememberUpdatedState(level)
  val currentSpeaking by rememberUpdatedState(speaking)
  Spacer(
    Modifier.fillMaxSize().clearAndSetSemantics {}.drawWithCache {
      val paint = AliaVoicePaint(size.width, size.height, shade, primary, highlight, dark)
      onDrawBehind {
        val phase = 2f * PI.toFloat() * elapsed / 4600f
        val breath = if (reduced) 0f else (1f - cos(phase)) / 2f
        val voice =
          when {
            reduced -> 0f
            currentLevel >= 0.0 -> sqrt(currentLevel.toFloat().coerceIn(0f, 1f))
            !currentSpeaking -> 0f
            else -> 0.48f + 0.22f * sin(phase * 4) + 0.15f * sin(phase * 7)
          }
        paint.draw(drawContext.canvas.nativeCanvas, breath, voice)
      }
    }
  )
}

/** `AliaLightCanvas.kt`'s voice paint: the shaded body, the feathered lip and the crest, drawn in the view's own size. */
private class AliaVoicePaint(
  private val width: Float,
  private val height: Float,
  shade: Int,
  primary: Int,
  highlight: Int,
  dark: Boolean,
) {
  private val left = max(0f, width - height * 2.2f)

  private fun withOpacity(color: Int, alpha: Float) = (color and 0xffffff) or ((alpha * 255).roundToInt() shl 24)

  private fun gradient(colors: IntArray, positions: FloatArray) =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
      shader = LinearGradient(left, 0f, width, 0f, colors, positions, Shader.TileMode.CLAMP)
    }

  private val bodyOpacity = if (dark) 0.23f else 0.13f
  private val body =
    gradient(
      intArrayOf(withOpacity(shade, bodyOpacity), withOpacity(shade, bodyOpacity * 1.16f), withOpacity(primary, 0f)),
      floatArrayOf(0f, 0.56f, 1f),
    )
  private val volume =
    gradient(
      intArrayOf(
        withOpacity(shade, 0f),
        withOpacity(shade, 0.065f),
        withOpacity(shade, 0.22f),
        withOpacity(primary, 0.43f),
        withOpacity(highlight, 0.66f),
        withOpacity(highlight, 0.84f),
      ),
      floatArrayOf(0f, 0.24f, 0.53f, 0.76f, 0.9f, 1f),
    )
  private val crest =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
      shader =
        RadialGradient(
          0f,
          0f,
          1f,
          intArrayOf(
            withOpacity(highlight, 0.68f),
            withOpacity(highlight, 0.56f),
            withOpacity(primary, 0.29f),
            withOpacity(primary, 0.052f),
            withOpacity(primary, 0f),
          ),
          floatArrayOf(0f, 0.27f, 0.55f, 0.82f, 1f),
          Shader.TileMode.CLAMP,
        )
    }
  private val lip = Path()
  private val featherPaint =
    IntArray(16) { index ->
      fun coverage(x: Float) = 0.96f * x * x * (3f - 2f * x)
      val before = coverage(index / 16f)
      ((coverage((index + 1) / 16f) - before) / (1f - before) * 255).roundToInt()
    }

  fun draw(canvas: Canvas, breath: Float, voice: Float) {
    if (width <= 0f || height <= 0f) return
    canvas.drawRoundRect(0f, 0f, width, height, height / 2, height / 2, body)
    val shoulder = width - height * (0.51f - breath * 0.045f + voice * 0.13f)
    val lowerShoulder = width - height * (0.48f - voice * 0.16f)
    val tip = width + height * (-0.041f + breath * 0.037f + voice * 0.13f)
    val top = height * (0.069f - breath * 0.05f - voice * 0.119f)
    val bottom = height * (0.949f + breath * 0.023f + voice * 0.083f)
    val middle = height * (0.51f - breath * 0.047f - voice * 0.076f)
    lip.reset()
    lip.moveTo(left, 0f)
    lip.cubicTo(left + (shoulder - left) * 0.53f, 0f, shoulder - height * 0.22f, top, shoulder, top)
    lip.cubicTo(tip - height * 0.14f, top, tip, middle - height * 0.24f, tip, middle)
    lip.cubicTo(tip, middle + height * 0.25f, tip - height * 0.12f, bottom, lowerShoulder, bottom)
    lip.cubicTo(lowerShoulder - height * 0.27f, bottom, left + (shoulder - left) * 0.47f, height, left, height)
    lip.close()
    for (index in featherPaint.indices) {
      val spread = 0.17f - (index + 0.5f) / featherPaint.size * 0.32f
      volume.alpha = featherPaint[index]
      canvas.save()
      canvas.scale(1f + spread * height / (width - left), 1f + spread * 1.26f, left, height / 2f)
      canvas.drawPath(lip, volume)
      canvas.restore()
    }
    val reach = 0.39f * breath + 0.22f * voice
    canvas.save()
    canvas.translate(width - height * (0.73f - reach), height * (0.14f + 0.28f * breath + 0.14f * voice))
    canvas.scale(height * (0.73f - 0.24f * breath + 0.19f * voice), height * (0.26f + 0.14f * breath + 0.14f * voice))
    crest.alpha = ((0.31f + 0.11f * breath + 0.49f * voice) * 255).roundToInt()
    canvas.drawCircle(0f, 0f, 1f, crest)
    canvas.restore()
  }
}
