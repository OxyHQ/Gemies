import AliaCaption
import AliaNativeControl
import SwiftUI

private struct InkMeasure: Equatable {
  let id, text: String
  let width: Double
}

private struct InkPreference: PreferenceKey {
  static var defaultValue: InkMeasure? { nil }
  static func reduce(value: inout InkMeasure?, nextValue: () -> InkMeasure?) {
    if let measurement = nextValue() { value = measurement }
  }
}

private struct RunKey: Equatable {
  let id, text: String
  let width, viewport: Double
  let visible, departing, reduced, paced, rtl: Bool
}

struct AliaLauncherScene: View {
  @ObservedObject var model: AliaLauncherModel

  var body: some View {
    GeometryReader { bounds in
      if let caption = model.caption {
        LiveCapsule(
          model: model, caption: caption, width: max(1, bounds.size.width - 2 * caption.bleed)
        )
        .environment(\.colorScheme, caption.dark ? .dark : .light)
      }
    }
  }
}

private struct CaptionEdges: ViewModifier {
  let moving: Bool
  let width, height: Double

  @ViewBuilder func body(content: Content) -> some View {
    if moving {
      let fade = min(0.125, (height * 0.075).rounded() / max(1, width))
      content.mask(
        LinearGradient(
          stops: [
            .init(color: .clear, location: 0), .init(color: .white, location: fade),
            .init(color: .white, location: 1 - fade), .init(color: .clear, location: 1),
          ], startPoint: .leading, endPoint: .trailing))
    } else {
      content
    }
  }
}

private struct LiveCapsule: View {
  @ObservedObject var model: AliaLauncherModel
  let caption: AliaPayload
  let width: Double
  @Environment(\.layoutDirection) private var direction
  @State private var measured: InkMeasure?
  @State private var reading = AliaReading(position: 0)
  @State private var previousID = ""

  private var natural: Double {
    guard measured?.id == caption.id, measured?.text == caption.text else { return 0 }
    return measured?.width ?? 0
  }
  private var viewport: Double {
    guard caption.limit > 0, !caption.showsTitle, natural > 0 else { return width }
    return min(
      caption.limit, max(caption.height, natural + 2 * max(6, (caption.height * 0.22).rounded())))
  }
  private var runKey: RunKey {
    RunKey(
      id: caption.id, text: caption.text, width: natural,
      viewport: caption.showsTitle ? 0 : viewport,
      visible: caption.visible, departing: caption.departing, reduced: caption.reduced,
      paced: caption.paced, rtl: direction == .rightToLeft)
  }
  private func ink(_ text: String) -> some View {
    AliaCaptionInk(
      text: text, size: caption.size, compact: caption.compact, padded: true,
      foreground: caption.foreground.ink
    ).fixedSize(horizontal: true, vertical: true)
  }
  private func position() -> (Double, Double) {
    if caption.showsTitle { return ((width - natural) / 2, 1) }
    return reading.sample()
  }
  private var scale: Double {
    caption.reduced && natural > width ? width / natural : 1
  }

  var body: some View {
    let inset = caption.bleed
    let height = caption.height
    let spectral = model.spectrum
    let voicePaint = caption.voice ? AliaVoiceDrawing(caption) : nil
    func light(outside: Bool) -> some View {
      let bleed = outside ? inset : 0
      return TimelineView(.animation(paused: !caption.visible || caption.reduced)) { _ in
        Canvas { context, size in
          var glow = context
          let core = CGRect(x: bleed, y: bleed, width: width, height: height)
          var mask = Path(roundedRect: core, cornerRadius: height / 2)
          if outside { mask.addRect(CGRect(origin: .zero, size: size)) }
          glow.clip(to: mask, style: FillStyle(eoFill: outside))
          glow.translateBy(x: bleed, y: bleed)
          let time = model.frameTime()
          if let voicePaint {
            let signal = model.signal(caption, at: time)
            voicePaint.draw(
              glow, width: width, height: height, breath: signal.breath, voice: signal.voice)
          } else {
            spectral?.draw(glow, width: width, height: height, time: caption.reduced ? 4100 : time)
          }
        }
      }
      .frame(width: width + 2 * bleed, height: height + 2 * bleed)
      .accessibilityHidden(true).allowsHitTesting(false)
    }
    return AliaNativeControl(
      label: caption.action, size: caption.size, width: width, height: height,
      disabled: caption.disabled,
      onActivate: activate, halo: { light(outside: true) }, light: { light(outside: false) }
    ) {
      TimelineView(
        .animation(
          paused: caption.showsTitle || caption.reduced || !caption.visible || !reading.animating)
      ) { _ in
        let (offset, opacity) = position()
        ink(caption.text)
          .scaleEffect(scale)
          .position(x: offset + natural / 2, y: height / 2)
          .opacity(natural > 0 ? opacity : 0)
      }
      .frame(width: width, height: height)
      .clipShape(Capsule())
      .modifier(
        CaptionEdges(moving: !caption.showsTitle && !caption.reduced, width: width, height: height)
      )
      .accessibilityHidden(true).allowsHitTesting(false)
    }
    .overlay {
      ink(caption.text)
        .background {
          GeometryReader { geometry in
            Color.clear.preference(
              key: InkPreference.self,
              value: InkMeasure(id: caption.id, text: caption.text, width: geometry.size.width))
          }
        }
        .onPreferenceChange(InkPreference.self) { value in
          guard let value, value != measured else { return }
          measured = value
          model.emit?("size", ["id": value.id, "text": value.text, "natural": value.width])
        }
        .hidden().accessibilityHidden(true).allowsHitTesting(false)
    }
    .overlay {
      ink(caption.title)
        .background {
          GeometryReader { geometry in
            Color.clear.preference(
              key: InkPreference.self,
              value: InkMeasure(
                id: "compact", text: caption.title,
                width: geometry.size.width + 2 * caption.buttonPadding))
          }
        }
        .onPreferenceChange(InkPreference.self) { value in
          if let value { model.emit?("compact", ["compactWidth": value.width]) }
        }
        .hidden().accessibilityHidden(true).allowsHitTesting(false)
    }
    .task(id: runKey) {
      guard caption.visible, natural > 0, !caption.showsTitle else {
        if caption.showsTitle { previousID = "" }
        return
      }
      let route = AliaReading.phrase(
        caption, viewport: viewport, physical: width, natural: natural,
        rtl: direction == .rightToLeft, changed: previousID != caption.id,
        initial: previousID.isEmpty, from: reading.sample().x)
      previousID = caption.id
      reading = route
      do { try await Task.sleep(nanoseconds: UInt64(route.duration * 1_000_000_000)) } catch {
        return
      }
      guard !Task.isCancelled else { return }
      reading = AliaReading(position: route.position)
      model.emit?(caption.departing ? "handoff" : "read", ["id": caption.id, "text": caption.text])
    }
  }

  private func activate() {
    guard !caption.disabled, caption.visible else { return }
    let time = model.frameTime()
    let (x, opacity) = position()
    let signal = model.signal(caption, at: time)
    model.emit?(
      "press",
      [
        "id": caption.id, "text": caption.text, "offset": x, "opacity": opacity,
        "frame": (caption.reduced ? 4100 : time.truncatingRemainder(dividingBy: 4400)) / 50,
        "breath": signal.breath, "voice": signal.voice,
      ])
  }
}
