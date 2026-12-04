package ai.gemies.bloom

import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import bloom.gemies.exchangepresentation.ExchangeRow
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.uimanager.ThemedReactContext
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import so.oxy.bloom.ui.Font

class ExchangeViewportTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun row(i: Int) =
        ExchangeRow(
            "id-$i",
            "Message $i",
            if (i == 0) "Today 4:01 AM" else "",
            if (i % 10 == 0) "Mira" else "",
            "mira",
            false,
            i % 10 != 0,
            true,
            if (i == 200) "Quoted message" else "",
            if (i == 200) "id-4" else "",
        )

    @Test
    fun preservesReaderPositionAndControlsAcrossReadOnlyUpdates() {
        compose.activityRule.scenario.onActivity {
            it.setTurnScreenOn(true)
            it.setShowWhenLocked(true)
        }
        val data = mutableStateOf((0..999).map(::row))
        val selected = mutableStateOf(setOf<String>())
        val authors = mutableListOf<String>()
        val copied = mutableListOf<String>()
        val requested = mutableListOf<String>()
        val boundary = mutableStateOf<String?>("first-page")
        var lineHeightPx = 0f
        compose.setContent {
            CompositionLocalProvider(
                LocalDensity provides Density(LocalDensity.current.density, 1.15f)
            ) {
                lineHeightPx = with(LocalDensity.current) { Font.body.lineHeight.toPx() }
                ExchangeViewport(
                    data.value,
                    selected.value,
                    ExchangeLabels("More", "Copy", "Select", "Select {text}"),
                    null,
                    true,
                    onAuthor = { authors.add(it) },
                    onCopy = { copied.add(it) },
                    onSelect = {
                        selected.value =
                            if (it in selected.value) selected.value - it else selected.value + it
                    },
                    onPosition = {},
                    avatar = { Box(Modifier.size(20.dp)) },
                    modifier = Modifier.size(340.dp, 420.dp),
                    oldestPageKey = boundary.value,
                    onOlder = { requested.add(it) },
                )
            }
        }
        compose.onNodeWithText("Message 999").assertIsDisplayed()
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText("Message 999", useUnmergedTree = true).performSemanticsAction(
            SemanticsActions.GetTextLayoutResult
        ) {
            it(layouts)
        }
        assertEquals(lineHeightPx, layouts.single().getLineBottom(0), 1f)
        assertTrue(
            compose.onAllNodes(hasText("Message ", substring = true)).fetchSemanticsNodes().size in
                2..24
        )
        val list = compose.onNode(hasScrollAction())
        compose.runOnIdle { data.value = (0..1002).map(::row) }
        compose.onNodeWithText("Message 1002").assertIsDisplayed()
        list.performScrollToIndex(1002 - 200)
        val reading = compose.onNodeWithText("Message 200").assertIsDisplayed()
        val before = reading.fetchSemanticsNode().boundsInRoot.top
        compose.runOnIdle { data.value = (-50..1003).map(::row) }
        reading.assertIsDisplayed()
        assertEquals(before, reading.fetchSemanticsNode().boundsInRoot.top, 1f)
        compose.onAllNodesWithText("Mira").onLast().performClick()
        compose.runOnIdle { assertEquals(listOf("mira"), authors) }
        compose.onNodeWithText("Quoted message").performClick()
        compose.onNodeWithText("Message 4").assertIsDisplayed()
        compose.onNodeWithText("Message 4").performTouchInput { longClick() }
        compose.onNodeWithText("Copy").performClick()
        compose.runOnIdle { assertEquals(listOf("id-4"), copied) }
        compose.onNodeWithText("Message 4").performTouchInput { longClick() }
        compose.onNodeWithText("Select").performClick()
        compose.onNodeWithContentDescription("Select Message 4").assertIsOn()
        compose.onNodeWithText("Message 3").performClick()
        compose.onNodeWithContentDescription("Select Message 3").assertIsOn()
        compose.onNodeWithContentDescription("Select Message 4").performClick()
        compose.runOnIdle { assertEquals(setOf("id-3"), selected.value) }
        list.performScrollToIndex(data.value.lastIndex)
        compose.runOnIdle { assertEquals(listOf("first-page"), requested) }
        compose.runOnIdle { boundary.value = null }
        compose.runOnIdle { boundary.value = "first-page" }
        compose.runOnIdle { assertEquals(listOf("first-page"), requested) }
        compose.runOnIdle { boundary.value = "prior-page" }
        compose.runOnIdle { assertEquals(listOf("first-page", "prior-page"), requested) }
    }

    @Test
    fun tapAndHoldUseTheVisibleActionButtonAsTheirAnchor() {
        val received = mutableListOf<Pair<String, ExchangeMenuAnchor>>()
        var density = 0f
        compose.setContent {
            density = LocalDensity.current.density
            ExchangeViewport(
                listOf(row(7)),
                emptySet(),
                ExchangeLabels("More", "Copy", "Select", "Select {text}"),
                null,
                false,
                onAuthor = {},
                onCopy = {},
                onSelect = {},
                onPosition = {},
                avatar = {},
                modifier = Modifier.size(340.dp, 420.dp),
                onActions = { id, anchor -> received.add(id to anchor) },
            )
        }
        val button = compose.onNodeWithContentDescription("More").assertIsDisplayed()
        val bounds = button.fetchSemanticsNode().boundsInRoot
        button.performClick()
        compose.onNodeWithText("Message 7").performTouchInput { longClick() }
        compose.runOnIdle {
            assertEquals(listOf("id-7", "id-7"), received.map { it.first })
            val measured = received.first().second
            assertEquals(measured, received.last().second)
            assertTrue(measured.above > 0f)
            assertTrue(measured.below >= 0f)
            val first = measured.button
            assertEquals(bounds.left / density, first.left, .75f)
            assertEquals(bounds.top / density, first.top, .75f)
            assertEquals(44f, first.width, .75f)
            assertEquals(44f, first.height, .75f)
        }
        compose.onNodeWithText("Copy").assertDoesNotExist()
    }

    @Test
    fun realHostReadsTheRowsAndDrawsTheFirstVectorFrameOnColdStart() {
        val ink = 0xffab6914.toInt()
        val frame =
            JavaOnlyMap.of(
                "duration",
                1.0,
                "length",
                1,
                "viewBox",
                JavaOnlyArray.of(0, 0, 20, 20),
                "paths",
                JavaOnlyArray.of(
                    JavaOnlyMap.of(
                        "fill",
                        ink.toDouble(),
                        "fillOpacity",
                        1.0,
                        "opacity",
                        JavaOnlyArray.of(1.0),
                        "d",
                        JavaOnlyArray.of("M0 0H20V20H0Z"),
                    )
                ),
            )
        val manager = ExchangeHostManager()
        lateinit var host: ExchangeHost
        lateinit var fabricParent: android.widget.FrameLayout
        compose.activityRule.scenario.onActivity { activity ->
            activity.setTurnScreenOn(true)
            activity.setShowWhenLocked(true)
            host =
                ExchangeHost(
                    ThemedReactContext(
                        BridgeReactContext(activity.applicationContext),
                        activity,
                        "LocalTest",
                        -1,
                    )
                )
            manager.reducedMotion(host, true)
            fabricParent =
                object : android.widget.FrameLayout(activity) {
                    override fun requestLayout() {
                        if (!isLaidOut) super.requestLayout()
                    }
                }
            fabricParent.addView(host)
            activity.setContentView(fabricParent)
        }
        compose.waitUntil(5000) { fabricParent.width > 0 && fabricParent.height > 0 }
        compose.runOnIdle {
            // Fabric sets the host's bounds once. ReactViewGroup then discards any layout
            // requests from its children, including the request after async rows and art arrive.
            host.measure(
                View.MeasureSpec.makeMeasureSpec(fabricParent.width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(fabricParent.height, View.MeasureSpec.EXACTLY),
            )
            host.layout(0, 0, fabricParent.width, fabricParent.height)
        }
        compose.runOnIdle {
            manager.rows(
                host,
                JavaOnlyArray.of(
                    JavaOnlyMap.of(
                        "id",
                        "test",
                        "author",
                        "Mira",
                        "authorId",
                        "mira",
                        "text",
                        "A local exchange",
                        "day",
                        "Today 4:01 AM",
                        "mine",
                        false,
                        "continues",
                        false,
                        "canCopy",
                        true,
                        "quote",
                        "",
                        "quoteId",
                        "",
                    )
                ),
            )
            manager.portraits(
                host,
                JavaOnlyMap.of(
                    "mira",
                    JavaOnlyMap.of("key", "test-first-frame", "canLoop", false, "firstFrame", frame),
                ),
            )
        }
        compose.waitUntil(5000) {
            compose.onAllNodesWithText("A local exchange").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText("Mira").assertIsDisplayed()
        // Draw the test host itself. PixelCopy of the activity window also includes the Pixel's
        // lock-screen transition and its generic test activity's action bar.
        var painted = 0
        compose.runOnIdle {
            val image =
                android.graphics.Bitmap.createBitmap(
                    host.width,
                    host.height,
                    android.graphics.Bitmap.Config.ARGB_8888,
                )
            host.draw(android.graphics.Canvas(image))
            for (x in 0 until image.width step 2) for (y in 0 until image.height step 2) {
                if (image.getPixel(x, y) == ink) painted++
            }
            image.recycle()
        }
        assertTrue("The real avatar painter should draw its first frame", painted > 12)
    }

    @Test
    fun measureFirstViewportAtDifferentHistoryLengths() {
        val device = InstrumentationRegistry.getInstrumentation()
        val width = (340 * compose.activity.resources.displayMetrics.density).roundToInt()
        val height = (420 * compose.activity.resources.displayMetrics.density).roundToInt()
        val inputs = listOf(100, 1000).associateWith { (0 until it).map(::row) }
        val samples = inputs.keys.associateWith { mutableListOf<Double>() }
        compose.activityRule.scenario.onActivity {
            it.setShowWhenLocked(true)
            it.setTurnScreenOn(true)
        }
        repeat(14) { run ->
            for (size in if (run % 2 == 0) inputs.keys.toList() else inputs.keys.reversed()) {
                val data = inputs.getValue(size)
                val ready = CountDownLatch(1)
                var started = 0L
                var firstLayout = 0L
                device.runOnMainSync {
                    started = SystemClock.elapsedRealtimeNanos()
                    val host =
                        ComposeView(compose.activity).apply {
                            setContent {
                                CompositionLocalProvider(
                                    LocalDensity provides
                                        Density(LocalDensity.current.density, 1.15f)
                                ) {
                                    Box(
                                        Modifier.onGloballyPositioned {
                                            if (
                                                firstLayout == 0L &&
                                                    it.size.width == width &&
                                                    it.size.height == height
                                            ) {
                                                firstLayout = SystemClock.elapsedRealtimeNanos()
                                                ready.countDown()
                                            }
                                        }
                                    ) {
                                        ExchangeViewport(
                                            data,
                                            emptySet(),
                                            ExchangeLabels(
                                                "More",
                                                "Copy",
                                                "Select",
                                                "Select {text}",
                                            ),
                                            null,
                                            true,
                                            {},
                                            {},
                                            {},
                                            {},
                                            { Box(Modifier.size(20.dp)) },
                                        )
                                    }
                                }
                            }
                        }
                    compose.activity.setContentView(host, ViewGroup.LayoutParams(width, height))
                    host.measure(
                        View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
                    )
                    host.layout(0, 0, width, height)
                }
                assertTrue(ready.await(5, TimeUnit.SECONDS))
                if (run >= 2) samples.getValue(size).add((firstLayout - started) / 1e6)
            }
        }
        for ((size, values) in samples) {
            val times = values.sorted()
            Log.i(
                "GemiesViewport",
                "Typed viewport first layout $size rows n=${times.size} median=${times[times.size / 2]} ms p95=${times[((times.size - 1) * .95).roundToInt()]} ms",
            )
        }
    }
}
