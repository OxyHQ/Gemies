import BloomUI
import Foundation
import SwiftUI

struct AliaPayload: Decodable, Equatable {
  let title, action, text, id, mode, size: String
  let height, limit, bleed: Double
  let compact, reduced, visible, disabled, departing, paced, dark, speaking: Bool
  let surface, foreground, primary, shade, highlight: Int

  var voice: Bool { mode == "voice" || mode == "voiceTitle" }
  var showsTitle: Bool { mode == "title" || mode == "voiceTitle" }
  var buttonPadding: Double { !compact && size == "lg" ? 12 : 8 }
}

extension Int {
  private var rgba: (Double, Double, Double, Double) {
    let n = UInt32(truncatingIfNeeded: self)
    return (
      Double(n >> 16 & 255) / 255, Double(n >> 8 & 255) / 255,
      Double(n & 255) / 255, Double(n >> 24) / 255
    )
  }
  var ink: BloomColor {
    let (r, g, b, a) = rgba
    return BloomColor(red: r, green: g, blue: b, opacity: a)
  }
  var paint: SwiftUI.Color {
    let (r, g, b, a) = rgba
    return SwiftUI.Color(.sRGB, red: r, green: g, blue: b, opacity: a)
  }
}

struct AliaField: Decodable {
  let stops, distances, opacity: [Double]
  let colors: [Int]
  var angular: Gradient {
    Gradient(stops: zip(stops, colors).map { .init(color: $1.paint, location: $0) })
  }
  var radial: Gradient {
    let reach = 0.5 + (distances.last ?? 0.57)
    return Gradient(
      stops: zip(distances, opacity).map {
        .init(color: .white.opacity($1), location: (0.5 + $0) / reach)
      })
  }
}

@MainActor final class AliaLauncherModel: ObservableObject {
  @Published private(set) var caption: AliaPayload?
  @Published var spectrum: AliaSpectrumDrawing?
  var emit: ((String, [String: Any]) -> Void)?
  var level = -1.0
  private var elapsed = 0.0
  private var resume: TimeInterval?
  func frameTime() -> Double {
    elapsed + (resume.map { (ProcessInfo.processInfo.systemUptime - $0) * 1000 } ?? 0)
  }
  func set(_ next: AliaPayload?) {
    guard next != caption else { return }
    let running = next?.visible == true && next?.reduced == false
    if running != (resume != nil) {
      elapsed = frameTime()
      resume = running ? ProcessInfo.processInfo.systemUptime : nil
    }
    caption = next
  }
  func signal(_ caption: AliaPayload, at elapsed: Double) -> (breath: Double, voice: Double) {
    guard !caption.reduced else { return (0, 0) }
    let phase = 2 * Double.pi * elapsed / 4600
    let fallback = caption.speaking ? 0.48 + 0.22 * sin(phase * 4) + 0.15 * sin(phase * 7) : 0
    return ((1 - cos(phase)) / 2, level < 0 ? fallback : sqrt(min(1, max(0, level))))
  }
}
