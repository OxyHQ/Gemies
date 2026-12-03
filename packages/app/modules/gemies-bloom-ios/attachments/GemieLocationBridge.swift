import Foundation
import SwiftUI
import BloomUI
import ChatAttachments

@MainActor @objc(GemieLocationBridge)
public final class GemieLocationBridge: NSObject {
  @objc public static func registerLocation() {
    BloomIslands.register("ChatLocation") { json, emit in
      guard let data = try? JSONDecoder().decode(LocationData.self, from: Data(json.utf8)) else { return nil }
      let hold: (() -> Void)? = data.hasHold ? { emit("hold", "null") } : nil
      return AnyView(ChatLocation(title: data.title, address: data.address, accessibilityLabel: data.accessibilityLabel,
        mapHeight: data.mapHeight, titleColor: data.text, addressColor: data.textMuted, markerColor: data.accent,
        onOpen: { emit("open", "null") }, onHold: hold,
        map: { LocationGrid(wash: data.wash, border: data.border) }))
    }
  }
}

private struct LocationData: Decodable {
  let title, address, accessibilityLabel: String
  let mapHeight: Double
  let text, textMuted, accent, wash, border: BloomColor
  let hasHold: Bool
}

/// Bloom's static map fallback. The shared view owns the pin and the press target.
/// A single decorative canvas fills the actual measured width, including narrow bubbles.
private struct LocationGrid: View {
  let wash: BloomColor
  let border: BloomColor
  @Environment(\.bloomPalette) private var palette

  var body: some View {
    Canvas { canvas, size in
      canvas.fill(Path(CGRect(origin: .zero, size: size)), with: .color(palette.color(wash)))
      let step: CGFloat = 28
      var lines = Path()
      for x in stride(from: step, through: size.width, by: step) {
        lines.addRect(CGRect(x: x - 1, y: 0, width: 1, height: size.height))
      }
      for y in stride(from: step, through: size.height, by: step) {
        lines.addRect(CGRect(x: 0, y: y - 1, width: size.width, height: 1))
      }
      canvas.fill(lines, with: .color(palette.color(border)))
    }.accessibilityHidden(true)
  }
}
