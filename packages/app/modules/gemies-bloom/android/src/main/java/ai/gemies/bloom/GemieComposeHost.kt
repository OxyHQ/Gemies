package ai.gemies.bloom

import androidx.compose.ui.platform.AbstractComposeView
import com.facebook.react.uimanager.ThemedReactContext

internal abstract class GemieComposeHost(react: ThemedReactContext) : AbstractComposeView(react) {
    // Fabric owns this host's bounds and its ReactViewGroup discards child layout requests.
    // Like BloomIslandView, lay out the composition inside those bounds when its content changes.
    private var layoutScheduled = false
    private val layoutContent = Runnable {
        layoutScheduled = false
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
        if (isAttachedToWindow && !layoutScheduled) {
            layoutScheduled = true
            postOnAnimation(layoutContent)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(layoutContent)
        layoutScheduled = false
        super.onDetachedFromWindow()
    }
}
