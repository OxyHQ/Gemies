import Foundation
import React
import SwiftUI
import UIKit

@MainActor @objc(GemieAliaLauncherView)
public final class GemieAliaLauncherView: UIView {
  private let model = AliaLauncherModel()
  private lazy var controller = UIHostingController(rootView: AliaLauncherScene(model: model))
  private var requested: AliaPayload?

  @objc public var onAliaCompactSize: RCTDirectEventBlock?
  @objc public var onAliaSize: RCTDirectEventBlock?
  @objc public var onAliaRead: RCTDirectEventBlock?
  @objc public var onAliaHandoff: RCTDirectEventBlock?
  @objc public var onAliaPress: RCTDirectEventBlock?
  @objc public var content: String? {
    didSet {
      requested = content.flatMap {
        try? JSONDecoder().decode(AliaPayload.self, from: Data($0.utf8))
      }
      updateContent()
    }
  }
  @objc public var spectrum: String? {
    didSet {
      guard oldValue != spectrum else { return }
      model.spectrum = spectrum.flatMap {
        try? JSONDecoder().decode(AliaField.self, from: Data($0.utf8))
      }
      .map(AliaSpectrumDrawing.init)
    }
  }
  @objc public var level: NSNumber? { didSet { model.level = level?.doubleValue ?? -1 } }

  public override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isAccessibilityElement = false
    controller.safeAreaRegions = []
    controller.view.backgroundColor = .clear
    addSubview(controller.view)
    model.emit = { [weak self] name, body in
      guard let self else { return }
      switch name {
      case "size": self.onAliaSize?(body)
      case "compact": self.onAliaCompactSize?(body)
      case "read": self.onAliaRead?(body)
      case "handoff": self.onAliaHandoff?(body)
      case "press":
        var snapshot = body
        if let window = self.window, let caption = self.requested {
          let capsule = self.bounds.insetBy(dx: caption.bleed, dy: caption.bleed)
          let frame = self.convert(capsule, to: window)
          snapshot["bounds"] = ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
        }
        self.onAliaPress?(snapshot)
      default: break
      }
    }
  }

  public required init?(coder: NSCoder) { return nil }

  // The drawing extends outside the capsule. Keep that halo transparent to adjacent controls.
  public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    guard let caption = requested, caption.visible, !caption.disabled else { return false }
    let pill = bounds.insetBy(dx: caption.bleed, dy: caption.bleed)
    let target = pill.insetBy(
      dx: -max(0, (44 - pill.width) / 2), dy: -max(0, (44 - pill.height) / 2))
    return target.contains(point)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    controller.view.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      controller.willMove(toParent: nil)
      controller.removeFromParent()
    } else if controller.parent == nil {
      var nextResponder = next
      while let candidate = nextResponder {
        if let parent = candidate as? UIViewController {
          parent.addChild(controller)
          controller.didMove(toParent: parent)
          break
        }
        nextResponder = candidate.next
      }
    }
    updateContent()
  }

  private func updateContent() {
    model.set(window == nil ? nil : requested)
  }
}
