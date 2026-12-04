package ai.gemies.bloom

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ComposeShader
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.RadialGradient
import android.graphics.RenderNode
import android.graphics.Shader
import android.graphics.SweepGradient
import android.os.Build
import androidx.annotation.RequiresApi
import kotlin.math.*

/**
 * The material clips its label to the pill. Both sides of the edge replay one optical recording, so
 * a voice sample constructs the feathered shape only once.
 */
@RequiresApi(Build.VERSION_CODES.Q)
internal class AliaLightRecording(width: Float, height: Float, bleed: Float) {
    private val pad = ceil(bleed).toInt()
    private val recordingWidth = ceil(width).toInt() + 2 * pad
    private val recordingHeight = ceil(height).toInt() + 2 * pad
    private val node =
        RenderNode("Alia light").apply {
            setPosition(-pad, -pad, recordingWidth - pad, recordingHeight - pad)
        }
    private var recordedTime = Float.NaN
    private var recordedVoice = Float.NaN

    fun draw(canvas: Canvas, time: Float, voice: Float, paint: (Canvas) -> Unit) {
        if (!canvas.isHardwareAccelerated) {
            paint(canvas)
            return
        }
        if (time != recordedTime || voice != recordedVoice || !node.hasDisplayList()) {
            val source = node.beginRecording(recordingWidth, recordingHeight)
            try {
                source.translate(pad.toFloat(), pad.toFloat())
                paint(source)
            } finally {
                node.endRecording()
            }
            recordedTime = time
            recordedVoice = voice
        }
        canvas.drawRenderNode(node)
    }

    fun release() = node.discardDisplayList()
}

internal data class AliaSpectrum(
    val colors: IntArray,
    val stops: FloatArray,
    val distances: FloatArray,
    val opacity: FloatArray,
)

/**
 * The web compositor and Compose use the same angular colour spectrum and signed-distance profile.
 * Each draw rotates one shader. Geometry, gradient stops and Paints live until the bounds change.
 */
internal class AliaSpectrumPaint(private val spectrum: AliaSpectrum) {
    private val rim =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) AliaRimPaint(spectrum) else null
    private var legacyMask: LegacyCapsuleMask? = null

    fun draw(canvas: Canvas, width: Float, height: Float, elapsed: Float) {
        if (width <= 0f || height <= 0f) return
        val radius = height / 2f
        val rail = max(0f, width - height)
        val perimeter = 2f * rail + 2f * PI.toFloat() * radius
        val progress = (elapsed % 4400f) / 4400f
        val turn = progress - 0.32f / (2f * PI.toFloat()) * sin(2f * PI.toFloat() * progress)
        var arc = turn * perimeter
        val x: Float
        val y: Float
        if (arc < rail) {
            x = radius + arc
            y = 0f
        } else if (arc - rail < PI.toFloat() * radius) {
            val angle = (arc - rail) / radius
            x = radius + rail + radius * sin(angle)
            y = radius - radius * cos(angle)
        } else {
            arc -= rail + PI.toFloat() * radius
            if (arc < rail) {
                x = radius + rail - arc
                y = height
            } else {
                val angle = (arc - rail) / radius
                x = radius - radius * sin(angle)
                y = radius + radius * cos(angle)
            }
        }
        val direction = atan2((x - width / 2f) / (width / 2f), (radius - y) / radius)
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                rim != null &&
                canvas.isHardwareAccelerated
        ) {
            rim.draw(canvas, width, height, height, radius, radius, radius, radius, direction)
        } else {
            var mask = legacyMask
            if (mask == null || mask.width != width || mask.height != height) {
                mask = LegacyCapsuleMask(width, height, spectrum)
                legacyMask = mask
            }
            mask.draw(canvas, direction)
        }
    }
}

private class LegacyCapsuleMask(val width: Float, val height: Float, spectrum: AliaSpectrum) {
    private val radius = height / 2f
    private val rail = (width - height).coerceAtLeast(0f)

    private val outer = radius + height * spectrum.distances.last()
    private val bleed = outer - radius
    private val transform = Matrix()
    private val sweep = SweepGradient(width / 2f, radius, spectrum.colors, spectrum.stops)
    private val maskStops =
        FloatArray(spectrum.distances.size) { (radius + height * spectrum.distances[it]) / outer }
    private val alphas =
        IntArray(spectrum.opacity.size) {
            Color.argb((255 * spectrum.opacity[it]).roundToInt(), 255, 255, 255)
        }

    private fun maskedPaint(mask: Shader) =
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = ComposeShader(sweep, mask, PorterDuff.Mode.DST_IN)
        }

    private val leftCap =
        maskedPaint(RadialGradient(radius, radius, outer, alphas, maskStops, Shader.TileMode.CLAMP))
    private val rightCap =
        maskedPaint(
            RadialGradient(radius + rail, radius, outer, alphas, maskStops, Shader.TileMode.CLAMP)
        )
    private val middle =
        maskedPaint(
            LinearGradient(
                0f,
                -bleed,
                0f,
                height + bleed,
                alphas.reversedArray() + alphas.drop(1).toIntArray(),
                FloatArray(maskStops.size * 2 - 1) { index ->
                    if (index < maskStops.size) (1f - maskStops[maskStops.lastIndex - index]) / 2f
                    else (1f + maskStops[index - maskStops.lastIndex]) / 2f
                },
                Shader.TileMode.CLAMP,
            )
        )

    fun draw(canvas: Canvas, direction: Float) {
        transform.setRotate(
            Math.toDegrees(direction.toDouble()).toFloat() - 270f,
            width / 2f,
            radius,
        )
        sweep.setLocalMatrix(transform)
        canvas.drawRect(-bleed, -bleed, radius, height + bleed, leftCap)
        canvas.drawRect(radius, -bleed, radius + rail, height + bleed, middle)
        canvas.drawRect(radius + rail, -bleed, width + bleed, height + bleed, rightCap)
    }
}

internal class AliaVoicePaint(
    private val width: Float,
    private val height: Float,
    shade: Int,
    primary: Int,
    highlight: Int,
    dark: Boolean,
) {
    private val left = max(0f, width - height * 2.2f)

    private fun withOpacity(color: Int, alpha: Float) =
        (color and 0xffffff) or ((alpha * 255).roundToInt() shl 24)

    private fun gradient(colors: IntArray, positions: FloatArray) =
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(left, 0f, width, 0f, colors, positions, Shader.TileMode.CLAMP)
        }

    private val bodyOpacity = if (dark) .23f else .13f
    private val body =
        gradient(
            intArrayOf(
                withOpacity(shade, bodyOpacity),
                withOpacity(shade, bodyOpacity * 1.16f),
                withOpacity(primary, 0f),
            ),
            floatArrayOf(0f, .56f, 1f),
        )
    private val volume =
        gradient(
            intArrayOf(
                withOpacity(shade, 0f),
                withOpacity(shade, .065f),
                withOpacity(shade, .22f),
                withOpacity(primary, .43f),
                withOpacity(highlight, .66f),
                withOpacity(highlight, .84f),
            ),
            floatArrayOf(0f, .24f, .53f, .76f, .9f, 1f),
        )
    private val crest =
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader =
                RadialGradient(
                    0f,
                    0f,
                    1f,
                    intArrayOf(
                        withOpacity(highlight, .68f),
                        withOpacity(highlight, .56f),
                        withOpacity(primary, .29f),
                        withOpacity(primary, .052f),
                        withOpacity(primary, 0f),
                    ),
                    floatArrayOf(0f, .27f, .55f, .82f, 1f),
                    Shader.TileMode.CLAMP,
                )
        }
    private val lip = Path()
    private val featherPaint =
        IntArray(16) { index ->
            fun coverage(x: Float) = .96f * x * x * (3f - 2f * x)
            val before = coverage(index / 16f)
            ((coverage((index + 1) / 16f) - before) / (1f - before) * 255).roundToInt()
        }

    fun draw(canvas: Canvas, breath: Float, voice: Float) {
        canvas.drawRoundRect(0f, 0f, width, height, height / 2, height / 2, body)
        val shoulder = width - height * (.51f - breath * .045f + voice * .13f)
        val lowerShoulder = width - height * (.48f - voice * .16f)
        val tip = width + height * (-.041f + breath * .037f + voice * .13f)
        val top = height * (.069f - breath * .05f - voice * .119f)
        val bottom = height * (.949f + breath * .023f + voice * .083f)
        val middle = height * (.51f - breath * .047f - voice * .076f)
        lip.reset()
        lip.moveTo(left, 0f)
        lip.cubicTo(
            left + (shoulder - left) * .53f,
            0f,
            shoulder - height * .22f,
            top,
            shoulder,
            top,
        )
        lip.cubicTo(tip - height * .14f, top, tip, middle - height * .24f, tip, middle)
        lip.cubicTo(tip, middle + height * .25f, tip - height * .12f, bottom, lowerShoulder, bottom)
        lip.cubicTo(
            lowerShoulder - height * .27f,
            bottom,
            left + (shoulder - left) * .47f,
            height,
            left,
            height,
        )
        lip.close()
        for (index in featherPaint.indices) {
            val spread = .17f - (index + .5f) / featherPaint.size * .32f
            volume.alpha = featherPaint[index]
            canvas.save()
            canvas.scale(
                1f + spread * height / (width - left),
                1f + spread * 1.26f,
                left,
                height / 2f,
            )
            canvas.drawPath(lip, volume)
            canvas.restore()
        }
        val reach = .39f * breath + .22f * voice
        canvas.save()
        canvas.translate(
            width - height * (.73f - reach),
            height * (.14f + .28f * breath + .14f * voice),
        )
        canvas.scale(
            height * (.73f - .24f * breath + .19f * voice),
            height * (.26f + .14f * breath + .14f * voice),
        )
        crest.alpha = ((.31f + .11f * breath + .49f * voice) * 255).roundToInt()
        canvas.drawCircle(0f, 0f, 1f, crest)
        canvas.restore()
    }
}
