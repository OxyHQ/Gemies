package ai.gemies.bloom

import androidx.test.platform.app.InstrumentationRegistry
import com.facebook.react.ViewManagerOnDemandReactPackage
import com.facebook.react.bridge.BridgeReactContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import so.oxy.bloom.islands.BloomIslandPackage

class GemiesBloomPackageTest {
    @Suppress("DEPRECATION")
    @Test fun discoveryResolvesEveryGeneratedAndAppHostByName() {
        val context = BridgeReactContext(InstrumentationRegistry.getInstrumentation().targetContext)
        val gemies = GemiesBloomPackage()
        val resolver: ViewManagerOnDemandReactPackage = gemies
        val generated = BloomIslandPackage().createViewManagers(context).map { it.name }
        val expected = generated + listOf("GemiesExchangeViewport", "GemiesChatLocation", "GemiesChatPoll", "GemiesChatContact")

        assertEquals(expected.toSet(), resolver.getViewManagerNames(context).toSet())
        for (name in expected) {
            assertEquals(name, resolver.createViewManager(context, name)?.name)
        }
        assertNull(resolver.createViewManager(context, "UnknownHost"))
        assertEquals(expected, gemies.createViewManagers(context).map { it.name })
    }
}
