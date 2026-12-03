package ai.gemies.bloom

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import androidx.compose.ui.platform.AbstractComposeView
import com.facebook.react.uimanager.ThemedReactContext

private class AttachmentEvent(surface: Int, id: Int, private val event: String, private val body: WritableMap) :
    Event<AttachmentEvent>(surface, id) {
    override fun getEventName() = event
    override fun getEventData() = body
    override fun canCoalesce() = event.endsWith("Size")
}

internal abstract class GemieComposeHost(private val react: ThemedReactContext) : AbstractComposeView(react) {
    protected fun emit(event: String, body: WritableMap = Arguments.createMap()) {
        if (!react.hasActiveReactInstance()) return
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(react, id) ?: return
        dispatcher.dispatchEvent(AttachmentEvent(UIManagerHelper.getSurfaceId(this), id, event, body))
    }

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
