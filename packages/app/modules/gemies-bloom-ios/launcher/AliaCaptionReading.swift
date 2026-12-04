import AliaCaption
import Foundation

struct AliaReading {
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

  mutating func hold(_ seconds: Double) {
    steps.append(Step(duration: seconds, from: position, to: position))
  }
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
    _ caption: AliaPayload, viewport: Double, physical: Double,
    natural: Double, rtl: Bool, changed: Bool, initial: Bool,
    from start: Double
  ) -> Self {
    let center = (viewport - natural) / 2
    var route = Self(position: start)
    if caption.departing {
      route.departing = true
      if !caption.reduced {
        route.travel(to: start + (rtl ? 1 : -1) * physical * 0.55, seconds: 0.14, softened: true)
      }
      return route
    }
    if caption.reduced {
      route.position = center
      route.hold(
        caption.voice
          ? (0.78 + min(0.65, Double(caption.text.count) * 0.028))
          : Double(aliaPromptHold(caption.text.count)) / 1000)
    } else if !caption.voice {
      let head = aliaPromptAnchor(viewport, natural, caption.height, rtl, false)
      let tail = aliaPromptAnchor(viewport, natural, caption.height, rtl, true)
      if changed { route.position = head }
      if head == tail {
        route.position = head
        route.hold(Double(aliaPromptHold(caption.text.count)) / 1000)
      } else {
        if changed { route.hold(1.3) }
        route.travel(to: tail, seconds: abs(tail - route.position) / max(38, caption.height * 2))
        route.hold(1.1)
      }
    } else {
      let inset = min(viewport / 6, max(4, (caption.height * 0.19).rounded()))
      let head = natural <= viewport ? center : rtl ? viewport - natural - inset : inset
      let tail = natural <= viewport ? center : rtl ? inset : viewport - natural - inset
      if changed {
        route.position = rtl ? -natural + inset : physical - (initial ? 0 : caption.height * 0.33)
        route.travel(to: head, seconds: 0.18, softened: true)
        route.hold(0.42)
      }
      let startOffset = route.position
      let distance = abs(tail - startOffset)
      if distance > 0.5 {
        let count =
          caption.paced
          ? min(16, max(1, Int(ceil(distance / max(1, (viewport - 2 * inset) * 0.72))))) : 1
        let speed = caption.height * (caption.paced ? 3.65 : 1.72)
        for index in 1...count {
          let target = startOffset + (tail - startOffset) * Double(index) / Double(count)
          route.travel(
            to: target, seconds: abs(route.position - target) / speed, softened: caption.paced)
          if index < count { route.hold(0.72) }
        }
      }
      route.hold(0.55 + min(0.54, Double(caption.text.count) * 0.016))
    }
    return route
  }
}
