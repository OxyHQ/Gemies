package ai.gemies.bloom

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.graphics.SweepGradient
import android.os.Build
import android.view.View
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

internal fun readAliaSpectrum(raw: String): AliaSpectrum {
    val field = JSONObject(raw)
    val colors = field.getJSONArray("colors")
    fun floats(key: String): FloatArray {
        val values = field.getJSONArray(key)
        return FloatArray(values.length()) { values.getDouble(it).toFloat() }
    }
    return AliaSpectrum(IntArray(colors.length()) { colors.getLong(it).toInt() },
        floats("stops"), floats("distances"), floats("opacity"))
}

// Positions are in the local Canvas coordinate system. Normalizing the gradient by
// each half-axis before rotating it matches the stretched conic field in the browser.
private const val RIM_SHADER = """
    uniform shader spectrum;
    uniform shader falloff;
    uniform float2 size;
    uniform float2 origin;
    uniform float4 corners;
    uniform float2 rotation;
    uniform float sourceHeight;

    half4 main(float2 coord) {
        float2 p = coord - origin;
        float2 edge = max(-p, p - size);
        float distance = length(max(edge, 0.0)) + min(max(edge.x, edge.y), 0.0);
        float2 far = size - p;
        if (max(p.x, p.y) < corners.x) distance = length(p - corners.x) - corners.x;
        else if (max(far.x, p.y) < corners.y) distance = length(float2(far.x, p.y) - corners.y) - corners.y;
        else if (max(p.x, far.y) < corners.z) distance = length(float2(p.x, far.y) - corners.z) - corners.z;
        else if (max(far.x, far.y) < corners.w) distance = length(far - corners.w) - corners.w;
        float d = distance / sourceHeight;
        if (d <= -0.5 || d >= 0.57) return half4(0.0);
        float2 v = 2.0 * p / size - 1.0;
        float2 direction = float2(v.y * rotation.x - v.x * rotation.y, -dot(v, rotation));
        return spectrum.eval(direction) * falloff.eval(float2(d, 0.0)).a;
    }
"""

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class AliaRimPaint(field: AliaSpectrum) {
    private val shader = RuntimeShader(RIM_SHADER)
    private val paint = Paint().also { it.shader = shader }

    init {
        val from = field.distances.first()
        val to = field.distances.last()
        val positions = FloatArray(field.distances.size) { (field.distances[it] - from) / (to - from) }
        val colors = IntArray(field.opacity.size) { Color.argb((255 * field.opacity[it]).roundToInt(), 255, 255, 255) }
        shader.setInputShader("spectrum", SweepGradient(0f, 0f, field.colors, field.stops))
        shader.setInputShader("falloff", LinearGradient(from, 0f, to, 0f, colors, positions, Shader.TileMode.CLAMP))
    }

    fun draw(canvas: Canvas, width: Float, height: Float, sourceHeight: Float,
             tl: Float, tr: Float, bl: Float, br: Float, angleRadians: Float,
             padX: Float = 0f, padY: Float = 0f) {
        if (width <= 0f || height <= 0f || sourceHeight <= 0f) return
        shader.setFloatUniform("size", width, height)
        shader.setFloatUniform("origin", padX, padY)
        shader.setFloatUniform("corners", tl, tr, bl, br)
        shader.setFloatUniform("rotation", cos(angleRadians), sin(angleRadians))
        shader.setFloatUniform("sourceHeight", sourceHeight)
        val reach = ceil(sourceHeight * .58f)
        canvas.drawRect(padX - reach, padY - reach, padX + width + reach, padY + height + reach, paint)
    }
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class AliaRimView(context: ThemedReactContext) : View(context) {
    var rim: AliaRimPaint? = null
    private val frame = FloatArray(9)

    fun updateFrame(bounds: ReadableArray?) {
        if (bounds?.size() != frame.size) return
        val density = resources.displayMetrics.density
        for (index in frame.indices) {
            val value = bounds.getDouble(index).toFloat()
            frame[index] = if (index == 6) value else value * density
        }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        rim?.draw(canvas, frame[0], frame[1], frame[7], frame[2], frame[3], frame[4], frame[5],
            frame[6], frame[8], frame[8])
    }
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class GemieAliaRimManager : SimpleViewManager<AliaRimView>() {
    companion object { const val NAME = "GemieAliaRim" }
    override fun getName() = NAME
    override fun createViewInstance(context: ThemedReactContext) = AliaRimView(context)

    @ReactProp(name = "field")
    fun setField(view: AliaRimView, value: String?) {
        view.rim = value?.let { AliaRimPaint(readAliaSpectrum(it)) }
        view.invalidate()
    }

    @ReactProp(name = "bounds")
    fun setBounds(view: AliaRimView, value: ReadableArray?) = view.updateFrame(value)
}
