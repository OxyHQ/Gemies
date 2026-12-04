package ai.gemies.bloom

import bloom.gemies.aliasheetheaderactions.AliaSheetHeaderActions__island
import so.oxy.bloom.islands.IslandRegistry
import so.oxy.bloom.ui.PageHeader

/** The modal owns navigation. Its in-page Compose header uses the same compiled toolbar as web. */
internal object GemieSheetHeader {
    fun register() {
        IslandRegistry.register("AliaSheetHeader") { props, send ->
            PageHeader(title = "Alia", inPage = true, toolbar = {
                AliaSheetHeaderActions__island(props, send)
            })
        }
    }
}
