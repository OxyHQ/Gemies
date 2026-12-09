// The Swift of `extern native "AliaLauncherPaint"` (modules/AliaLauncherPaint/AliaLauncherPaint.bloom): the launcher's reading line and
// Alia's voice light, painted inside the Bloom button that owns the press, the glass and the spectrum (`AskAlia`).
//
// Ported from the SDK's React Native host (`AliaCaptionReading.swift`, `AliaLauncherModel.swift`, `AliaLauncherScene.swift`,
// `AliaLightDrawing.swift`, in packages/app/modules/gemies-bloom-ios before the Expo app was deleted): the reading's routes,
// holds and hand-off and the voice drawing are the same numbers. The view manager, the JSON payload, the spectrum (Bloom's
// `.aliaLight()` now), the glass control and the press snapshot of the React sheet's morph are gone: Bloom draws those.
//
// The functions have the interface's names and labels: a SwiftUI build calls an `extern native` view by its bare name.

import BloomUI
import SwiftUI

private func launcherHeight(_ size: String) -> Double {
  switch size {
  case "xs": return 28
  case "sm": return 32
  case "lg": return 44
  default: return 36
  }
}

/// `aliaPromptHold` of `AliaCaption.bloom`.
private func promptHold(_ characters: Int) -> Double { Double(2300 + min(1600, characters * 35)) / 1000 }

/// One end of a phrase's route in its window (`aliaPromptTravel` of `AliaCaption.bloom`, not adaptive).
private func promptAnchor(_ viewport: Double, _ natural: Double, _ height: Double, _ rtl: Bool, _ trailing: Bool) -> Double {
  let inset = min(viewport / 5, max(4, (height * 0.14).rounded()))
  let fits = natural <= viewport - 2 * inset
  let center = (viewport - natural) / 2
  let left = fits ? center : viewport - inset - natural
  let right = fits ? center : inset
  let start = rtl ? left : right
  let end = rtl ? right : left
  return trailing ? end : start
}

/// One reading of a phrase: the steps of its travel and holds, sampled by the clock (`AliaCaptionReading.swift`).
private struct AliaReading {
  struct Step {
    var duration: Double, from: Double, to: Double
    var softened = false
  }
  var began = ProcessInfo.processInfo.systemUptime
  var position: Double
  var steps: [Step] = []
  var departing = false
  var duration: Double { steps.reduce(0) { $0 + $1.duration } }
  var animating: Bool { steps.contains { $0.from != $0.to } }

  mutating func hold(_ seconds: Double) { steps.append(Step(duration: seconds, from: position, to: position)) }

  mutating func travel(to end: Double, seconds: Double, softened: Bool = false) {
    steps.append(Step(duration: max(0.001, seconds), from: position, to: end, softened: softened))
    position = end
  }

  func sample() -> (x: Double, opacity: Double) {
    var time = max(0, ProcessInfo.processInfo.systemUptime - began)
    for step in steps {
      if time < step.duration {
        var ratio = time / step.duration
        if step.softened { ratio = ratio * ratio * (3 - 2 * ratio) }
        return (step.from + (step.to - step.from) * ratio, departing ? 1 - 0.75 * ratio : 1)
      }
      time -= step.duration
    }
    return (position, departing ? 0.25 : 1)
  }

  static func phrase(
    text: String, voice: Bool, reduced: Bool, departing: Bool, paced: Bool, height: Double,
    viewport: Double, natural: Double, rtl: Bool, changed: Bool, initial: Bool, from start: Double
  ) -> Self {
    let center = (viewport - natural) / 2
    var route = Self(position: start)
    if departing {
      route.departing = true
      if !reduced { route.travel(to: start + (rtl ? 1 : -1) * viewport * 0.55, seconds: 0.14, softened: true) }
      return route
    }
    if reduced {
      route.position = center
      route.hold(voice ? (0.78 + min(0.65, Double(text.count) * 0.028)) : promptHold(text.count))
    } else if !voice {
      let head = promptAnchor(viewport, natural, height, rtl, false)
      let tail = promptAnchor(viewport, natural, height, rtl, true)
      if changed { route.position = head }
      if head == tail {
        route.position = head
        route.hold(promptHold(text.count))
      } else {
        if changed { route.hold(1.3) }
        route.travel(to: tail, seconds: abs(tail - route.position) / max(38, height * 2))
        route.hold(1.1)
      }
    } else {
      let inset = min(viewport / 6, max(4, (height * 0.19).rounded()))
      let head = natural <= viewport ? center : rtl ? viewport - natural - inset : inset
      let tail = natural <= viewport ? center : rtl ? inset : viewport - natural - inset
      if changed {
        route.position = rtl ? -natural + inset : viewport - (initial ? 0 : height * 0.33)
        route.travel(to: head, seconds: 0.18, softened: true)
        route.hold(0.42)
      }
      let startOffset = route.position
      let distance = abs(tail - startOffset)
      if distance > 0.5 {
        let count = paced ? min(16, max(1, Int(ceil(distance / max(1, (viewport - 2 * inset) * 0.72))))) : 1
        let speed = height * (paced ? 3.65 : 1.72)
        for index in 1...count {
          let target = startOffset + (tail - startOffset) * Double(index) / Double(count)
          route.travel(to: target, seconds: abs(route.position - target) / speed, softened: paced)
          if index < count { route.hold(0.72) }
        }
      }
      route.hold(0.55 + min(0.54, Double(text.count) * 0.016))
    }
    return route
  }
}

private struct InkWidth: PreferenceKey {
  static var defaultValue: [String: Double] { [:] }
  static func reduce(value: inout [String: Double], nextValue: () -> [String: Double]) {
    value.merge(nextValue()) { $1 }
  }
}

private struct RunKey: Equatable {
  let phrase, text: String
  let natural, viewport: Double
  let departing, reduced, paced, rtl: Bool
}

/// The launcher's line (`AliaLauncherScene.swift`'s caption), as wide as what it shows.
private struct AliaCaptionLine: View {
  let title, text, phrase, mode, size: String
  let readingLimit: Double
  let departing, paced: Bool
  let onRead: (() -> Void)?
  let onHandoff: (() -> Void)?
  @Environment(\.layoutDirection) private var direction
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var widths: [String: Double] = [:]
  @State private var reading = AliaReading(position: 0)
  @State private var previous = ""

  private var voice: Bool { mode == "voice" || mode == "voiceTitle" }
  private var showsTitle: Bool { mode == "title" || mode == "voiceTitle" }
  private var shown: String { showsTitle ? title : text }
  private var height: Double { launcherHeight(size) }
  private var natural: Double { widths["ink:" + shown] ?? 0 }
  private var titleWidth: Double { widths["title:" + title] ?? 0 }
  private var viewport: Double {
    guard readingLimit > 0, !showsTitle, natural > 0 else { return titleWidth }
    return min(readingLimit, max(height, natural + 2 * max(6, (height * 0.22).rounded())))
  }
  private var font: Font {
    switch size {
    case "xs": return .caption.weight(.semibold)
    case "lg": return .headline.weight(.medium)
    default: return .body.weight(.medium)
    }
  }

  private func ink(_ value: String, key: String) -> some View {
    Text(value).font(font).lineLimit(1).fixedSize()
      .background(GeometryReader { geometry in
        Color.clear.preference(key: InkWidth.self, value: [key + value: geometry.size.width])
      })
  }

  var body: some View {
    let moving = !showsTitle && !reduced
    TimelineView(.animation(paused: showsTitle || reduced || !reading.animating)) { _ in
      let (offset, opacity) = showsTitle ? ((viewport - natural) / 2, 1.0) : reading.sample()
      ink(shown, key: "ink:")
        .scaleEffect(reduced && natural > viewport && natural > 0 ? viewport / natural : 1, anchor: .leading)
        .offset(x: offset)
        .opacity(natural > 0 ? opacity : 0)
        .frame(width: viewport, alignment: .leading)
    }
    .background(ink(title, key: "title:").hidden())
    .clipped()
    .mask(
      LinearGradient(
        stops: moving
          ? [
            .init(color: .clear, location: 0),
            .init(color: .white, location: min(0.125, (height * 0.075).rounded() / max(1, viewport))),
            .init(color: .white, location: 1 - min(0.125, (height * 0.075).rounded() / max(1, viewport))),
            .init(color: .clear, location: 1),
          ] : [.init(color: .white, location: 0), .init(color: .white, location: 1)],
        startPoint: .leading, endPoint: .trailing)
    )
    .animation(reduced ? nil : .easeOut(duration: 0.22), value: viewport)
    .onPreferenceChange(InkWidth.self) { widths.merge($0) { $1 } }
    .accessibilityHidden(true)
    .allowsHitTesting(false)
    .task(id: RunKey(
      phrase: phrase, text: shown, natural: natural, viewport: viewport, departing: departing, reduced: reduced,
      paced: paced, rtl: direction == .rightToLeft)
    ) {
      guard natural > 0, !showsTitle else {
        if showsTitle { previous = "" }
        return
      }
      let route = AliaReading.phrase(
        text: shown, voice: voice, reduced: reduced, departing: departing, paced: paced, height: height,
        viewport: viewport, natural: natural, rtl: direction == .rightToLeft, changed: previous != phrase,
        initial: previous.isEmpty, from: reading.sample().x)
      previous = phrase
      reading = route
      do { try await Task.sleep(nanoseconds: UInt64(route.duration * 1_000_000_000)) } catch { return }
      guard !Task.isCancelled else { return }
      reading = AliaReading(position: route.position)
      if departing { onHandoff?() } else { onRead?() }
    }
  }
}

func aliaCaption(
  title: String, text: String, phrase: String, mode: String, size: String, readingLimit: Double,
  departing: Bool, paced: Bool, onRead: (() -> Void)?, onHandoff: (() -> Void)?
) -> some View {
  AliaCaptionLine(
    title: title, text: text, phrase: phrase, mode: mode, size: size, readingLimit: readingLimit,
    departing: departing, paced: paced, onRead: onRead, onHandoff: onHandoff)
}

/// `AliaLightDrawing.swift`'s voice drawing, in the view's own size, coloured by the speaker's accent.
private struct AliaVoiceDrawing {
  let body, volume, crest: Gradient
  static let feather = (0..<16).map { index -> Double in
    func coverage(_ x: Double) -> Double { 0.96 * x * x * (3 - 2 * x) }
    let before = coverage(Double(index) / 16)
    return (coverage(Double(index + 1) / 16) - before) / (1 - before)
  }

  init(accent: BloomRGBA, dark: Bool) {
    let primary = accent.color
    let shade = accent.mixed(with: BloomRGBA(red: 0, green: 0, blue: 0), dark ? 0.28 : 0.15).color
    let highlight = accent.mixed(with: BloomRGBA(red: 1, green: 1, blue: 1), dark ? 0.31 : 0.22).color
    let base = dark ? 0.23 : 0.13
    body = Gradient(stops: [
      .init(color: shade.opacity(base), location: 0),
      .init(color: shade.opacity(base * 1.16), location: 0.56),
      .init(color: primary.opacity(0), location: 1),
    ])
    volume = Gradient(stops: [
      .init(color: shade.opacity(0), location: 0),
      .init(color: shade.opacity(0.065), location: 0.24),
      .init(color: shade.opacity(0.22), location: 0.53),
      .init(color: primary.opacity(0.43), location: 0.76),
      .init(color: highlight.opacity(0.66), location: 0.90),
      .init(color: highlight.opacity(0.84), location: 1),
    ])
    crest = Gradient(stops: [
      .init(color: highlight.opacity(0.68), location: 0),
      .init(color: highlight.opacity(0.56), location: 0.27),
      .init(color: primary.opacity(0.29), location: 0.55),
      .init(color: primary.opacity(0.052), location: 0.82),
      .init(color: primary.opacity(0), location: 1),
    ])
  }

  func draw(_ context: GraphicsContext, width: Double, height: Double, breath: Double, voice: Double) {
    guard width > 0, height > 0 else { return }
    let left = max(0, width - height * 2.2)
    let start = CGPoint(x: left, y: 0)
    let end = CGPoint(x: width, y: 0)
    context.fill(
      Path(roundedRect: CGRect(x: 0, y: 0, width: width, height: height), cornerRadius: height / 2),
      with: .linearGradient(body, startPoint: start, endPoint: end))
    let shoulder = width - height * (0.51 - breath * 0.045 + voice * 0.13)
    let lower = width - height * (0.48 - voice * 0.16)
    let tip = width + height * (-0.041 + breath * 0.037 + voice * 0.13)
    let top = height * (0.069 - breath * 0.05 - voice * 0.119)
    let bottom = height * (0.949 + breath * 0.023 + voice * 0.083)
    let middle = height * (0.51 - breath * 0.047 - voice * 0.076)
    func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y) }
    var shape = Path()
    shape.move(to: start)
    shape.addCurve(
      to: point(shoulder, top), control1: point(left + (shoulder - left) * 0.53, 0),
      control2: point(shoulder - height * 0.22, top))
    shape.addCurve(
      to: point(tip, middle), control1: point(tip - height * 0.14, top), control2: point(tip, middle - height * 0.24))
    shape.addCurve(
      to: point(lower, bottom), control1: point(tip, middle + height * 0.25),
      control2: point(tip - height * 0.12, bottom))
    shape.addCurve(
      to: point(left, height), control1: point(lower - height * 0.27, bottom),
      control2: point(left + (shoulder - left) * 0.47, height))
    shape.closeSubpath()
    for (index, alpha) in Self.feather.enumerated() {
      let spread = 0.17 - (Double(index) + 0.5) / 16 * 0.32
      var layer = context
      layer.opacity = alpha
      layer.translateBy(x: left, y: height / 2)
      layer.scaleBy(x: 1 + spread * height / (width - left), y: 1 + spread * 1.26)
      layer.translateBy(x: -left, y: -height / 2)
      layer.fill(shape, with: .linearGradient(volume, startPoint: start, endPoint: end))
    }
    var shine = context
    shine.opacity = 0.31 + 0.11 * breath + 0.49 * voice
    shine.translateBy(
      x: width - height * (0.73 - 0.39 * breath - 0.22 * voice), y: height * (0.14 + 0.28 * breath + 0.14 * voice))
    shine.scaleBy(
      x: height * (0.73 - 0.24 * breath + 0.19 * voice), y: height * (0.26 + 0.14 * breath + 0.14 * voice))
    shine.fill(
      Path(ellipseIn: CGRect(x: -1, y: -1, width: 2, height: 2)),
      with: .radialGradient(crest, center: .zero, startRadius: 0, endRadius: 1))
  }
}

private struct AliaVoiceLightView: View {
  let level: Double
  let speaking: Bool
  let speaker: String
  @Environment(\.bloomPalette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var began = ProcessInfo.processInfo.systemUptime

  var body: some View {
    // `aliaVoicePalette` of the SDK: Alia's voice in the primary colour, the person's in the tertiary.
    let drawing = AliaVoiceDrawing(accent: palette.rgba(speaker == "user" ? "tertiary" : "primary"), dark: palette.scheme == .dark)
    TimelineView(.animation(paused: reduced)) { _ in
      Canvas { context, size in
        let elapsed = ((ProcessInfo.processInfo.systemUptime - began) * 1000).truncatingRemainder(dividingBy: 4600)
        let phase = 2 * Double.pi * elapsed / 4600
        let breath = reduced ? 0 : (1 - cos(phase)) / 2
        let voice: Double =
          reduced ? 0
          : level >= 0 ? sqrt(min(1, max(0, level)))
          : speaking ? 0.48 + 0.22 * sin(phase * 4) + 0.15 * sin(phase * 7) : 0
        drawing.draw(context, width: size.width, height: size.height, breath: breath, voice: voice)
      }
    }
    .accessibilityHidden(true)
    .allowsHitTesting(false)
  }
}

func aliaVoiceLight(level: Double, speaking: Bool, speaker: String) -> some View {
  AliaVoiceLightView(level: level, speaking: speaking, speaker: speaker)
}
