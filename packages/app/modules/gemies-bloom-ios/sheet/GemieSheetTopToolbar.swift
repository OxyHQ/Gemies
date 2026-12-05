import AliaSheetToolbarActions
import BloomUI
import Foundation
import SwiftUI

@MainActor @objc(GemieSheetTopToolbar)
public final class GemieSheetTopToolbar: NSObject {
  @objc public static func registerTopToolbar() {
    BloomIslands.register("AliaSheetTopToolbar") { props, emit in
      guard let actions = AliaSheetToolbarActions__island(props: props, emit: emit) else { return nil }
      return AnyView(SheetToolbar(actions: actions))
    }
  }
}

// This island sits inside an existing sheet. Give the toolbar its own navigation
// context so it cannot change the outer conversation's title or navigation items.
private struct SheetToolbar: View {
  let actions: AnyView
  @ScaledMetric(relativeTo: .headline) private var height = 60.0

  var body: some View {
    SwiftUI.NavigationStack {
      SwiftUI.Color.clear
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
          ToolbarItem(placement: .navigationBarLeading) {
            SwiftUI.Text("Alia").font(.headline).accessibilityAddTraits(.isHeader)
          }
          ToolbarItem(placement: .navigationBarTrailing) { actions }
        }
    }
    .frame(height: height)
  }
}
