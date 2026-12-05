package ai.gemies.bloom

import android.os.Build
import com.facebook.react.BaseReactPackage
import com.facebook.react.ViewManagerOnDemandReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import so.oxy.bloom.islands.BloomIslandPackage
import so.oxy.bloom.islands.BloomIslandViewManager
import so.oxy.bloom.islands.IslandRegistry

/** The SDK can run in other apps with different sets of compiled Bloom islands. */
private class GemiesBloomCapabilities(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "GemiesBloom"

    override fun getConstants(): Map<String, Any> =
        mapOf(
            "composerSuggestionsVersion" to if (IslandRegistry.islands.containsKey("ComposerSuggestions")) 1 else 0,
            "islandNames" to IslandRegistry.islands.keys.toList(),
        )
}

class GemiesBloomPackage : BaseReactPackage(), ViewManagerOnDemandReactPackage {
    private companion object {
        val hostFactories: Map<String, () -> ViewManager<in Nothing, in Nothing>> = mapOf(
            BloomIslandViewManager.NAME to ::BloomIslandViewManager,
            ExchangeHostManager.NAME to ::ExchangeHostManager,
            ChatLocationManager.NAME to ::ChatLocationManager,
            ChatPollManager.NAME to ::ChatPollManager,
            GemieAliaLauncherManager.NAME to ::GemieAliaLauncherManager,
            ChatContactManager.NAME to ::ChatContactManager,
        ) + (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            mapOf(GemieAliaRimManager.NAME to ::GemieAliaRimManager) else emptyMap())
    }

    private val islands = BloomIslandPackage()

    init {
        GemieSettingsPanels.register()
        GemieSheetTopToolbar.register()
    }

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == "GemiesBloom") GemiesBloomCapabilities(reactContext) else islands.getModule(name, reactContext)

    override fun getViewManagerNames(reactContext: ReactApplicationContext): Collection<String> = hostFactories.keys

    override fun createViewManager(reactContext: ReactApplicationContext, viewManagerName: String): ViewManager<in Nothing, in Nothing>? =
        hostFactories[viewManagerName]?.invoke()

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<in Nothing, in Nothing>> =
        hostFactories.values.map { create -> create() }

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        islands.getReactModuleInfoProvider().getReactModuleInfos() +
            ("GemiesBloom" to ReactModuleInfo(
                "GemiesBloom", GemiesBloomCapabilities::class.java.name, false, false, false, false
            ))
    }
}
