import SwiftUI

/// The CSS conic field uses normalized x/y. Draw in the unit square to keep the same
/// angular distribution as the rounded-rectangle shader on Android.
struct AliaSpectrumDrawing {
  let angular: Gradient
  let radial: Gradient
  let reach: Double

  init(_ field: AliaField) {
    angular = field.angular
    radial = field.radial
    reach = 0.5 + (field.distances.last ?? 0.57)
  }

  func draw(_ context: GraphicsContext, width: Double, height: Double, time: Double) {
    let radius = height / 2
    let rail = max(0, width - height)
    let progress = time.truncatingRemainder(dividingBy: 4400) / 4400
    let phase = progress - 0.32 / (2 * .pi) * sin(progress * 2 * .pi)
    var arc = phase * (2 * rail + 2 * .pi * radius)
    let x: Double
    let y: Double
    if arc < rail {
      x = radius + arc
      y = 0
    } else if arc - rail < .pi * radius {
      let theta = (arc - rail) / radius
      x = radius + rail + radius * sin(theta)
      y = radius - radius * cos(theta)
    } else {
      arc -= rail + .pi * radius
      if arc < rail {
        x = radius + rail - arc
        y = height
      } else {
        let theta = (arc - rail) / radius
        x = radius - radius * sin(theta)
        y = radius + radius * cos(theta)
      }
    }
    let angle = atan2((x - width / 2) / (width / 2), (radius - y) / radius)
    let outer = height * reach
    let bleed = outer - radius
    context.drawLayer { glow in
      var unit = glow
      unit.scaleBy(x: width, y: height)
      unit.fill(
        Path(CGRect(x: -1, y: -1, width: 3, height: 3)),
        with: .conicGradient(
          angular, center: CGPoint(x: 0.5, y: 0.5), angle: .radians(angle - 1.5 * .pi)))
      glow.blendMode = .destinationIn
      glow.drawLayer { mask in
        for (left, center) in [(-bleed, radius), (radius + rail, radius + rail)] {
          let box = CGRect(x: left, y: -bleed, width: outer, height: 2 * outer)
          mask.fill(
            Path(box),
            with: .radialGradient(
              radial, center: CGPoint(x: center, y: radius),
              startRadius: 0, endRadius: outer))
        }
        guard rail > 0 else { return }
        for direction in [-1.0, 1.0] {
          let box = CGRect(
            x: radius, y: direction < 0 ? -bleed : radius, width: rail, height: outer)
          mask.fill(
            Path(box),
            with: .linearGradient(
              radial, startPoint: CGPoint(x: 0, y: radius),
              endPoint: CGPoint(x: 0, y: radius + direction * outer)))
        }
      }
    }
  }
}

struct AliaVoiceDrawing {
  let body, volume, crest: Gradient
  static let feather = (0..<16).map { index -> Double in
    func coverage(_ x: Double) -> Double { 0.96 * x * x * (3 - 2 * x) }
    let before = coverage(Double(index) / 16)
    return (coverage(Double(index + 1) / 16) - before) / (1 - before)
  }

  init(_ caption: AliaPayload) {
    let primary = caption.primary.paint
    let shade = caption.shade.paint
    let highlight = caption.highlight.paint
    let base = caption.dark ? 0.23 : 0.13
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

  func draw(
    _ context: GraphicsContext, width: Double, height: Double, breath: Double, voice: Double
  ) {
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
      to: point(tip, middle), control1: point(tip - height * 0.14, top),
      control2: point(tip, middle - height * 0.24))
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
      x: width - height * (0.73 - 0.39 * breath - 0.22 * voice),
      y: height * (0.14 + 0.28 * breath + 0.14 * voice))
    shine.scaleBy(
      x: height * (0.73 - 0.24 * breath + 0.19 * voice),
      y: height * (0.26 + 0.14 * breath + 0.14 * voice))
    shine.fill(
      Path(ellipseIn: CGRect(x: -1, y: -1, width: 2, height: 2)),
      with: .radialGradient(crest, center: .zero, startRadius: 0, endRadius: 1))
  }
}
