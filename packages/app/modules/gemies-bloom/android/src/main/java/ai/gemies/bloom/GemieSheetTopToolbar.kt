package ai.gemies.bloom

import bloom.gemies.aliasheettoolbaractions.AliaSheetToolbarActions__island
import so.oxy.bloom.islands.IslandRegistry
import so.oxy.bloom.ui.TopToolbar

/** The modal owns navigation. Its in-page Compose top toolbar uses the same compiled toolbar as web. */
internal object GemieSheetTopToolbar {
    fun register() {
        IslandRegistry.register("AliaSheetTopToolbar") { props, send ->
            TopToolbar(title = "Alia", inPage = true, toolbar = {
                AliaSheetToolbarActions__island(props, send)
            })
        }
    }
}
