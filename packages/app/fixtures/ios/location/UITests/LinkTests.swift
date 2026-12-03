import XCTest
import UIKit

final class LinkTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")

  private func open(renderer: String, layout: String, narrow: Bool = false, cover: String = "image",
                    direction: String = "incoming") -> XCUIElement {
    continueAfterFailure = false
    app.launch()
    app.open(URL(string: "gemies://__fixtures/link?renderer=\(renderer)&layout=\(layout)&narrow=\(narrow ? 1 : 0)&cover=\(cover)&direction=\(direction)")!)
    let link = app.descendants(matching: .any).matching(identifier: "link-card").firstMatch
    XCTAssertTrue(link.waitForExistence(timeout: 40), app.debugDescription)
    XCTAssertTrue(link.isHittable)
    XCTAssertEqual(link.label, "Components and colors")
    return link
  }

  func testOriginalLinkOwnsTapHoldAndAccessibility() {
    for direction in ["incoming", "outgoing"] {
      let link = open(renderer: "swift", layout: "inline", direction: direction)
      XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "link-card").count, 1)
      link.press(forDuration: 0.85)
      XCTAssertEqual(app.staticTexts["link-receipts"].label, "0 opens, 1 holds")
      link.tap()
      XCTAssertEqual(app.staticTexts["link-receipts"].label, "1 opens, 1 holds")
    }
  }

  func testOriginalAndCompiledCoverKeepTheirSizeAndImage() {
    for (layout, narrow, cover) in [("large", true, "image"), ("inline", false, "image"), ("large", false, "none")] {
      let original = open(renderer: "fabric", layout: layout, narrow: narrow, cover: cover)
      let previous = original.frame
      let previousImage = original.screenshot().image
      let compiled = open(renderer: "swift", layout: layout, narrow: narrow, cover: cover)
      // Height comes from the compiled subtree after Fabric assigns the live page width.
      let height = NSPredicate { _, _ in abs(compiled.frame.height - previous.height) <= 4 }
      XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: height, object: nil)], timeout: 5), .completed)
      XCTAssertEqual(compiled.frame.width, previous.width, accuracy: 1)
      XCTAssertTrue(app.staticTexts["link-renderer"].label == "swift")
      if cover == "image" {
        let reference = sampleCover(previousImage, inline: layout == "inline")
        let actual = sampleCover(compiled.screenshot().image, inline: layout == "inline")
        let delta = zip(reference, actual).map { abs(Int($0) - Int($1)) }
        XCTAssertLessThan(delta.reduce(0, +) / max(1, delta.count), 18)
        XCTAssertGreaterThan(Set(reference).count, 15)
      }
    }
  }

  private func sampleCover(_ image: UIImage, inline: Bool) -> [UInt8] {
    guard let cg = image.cgImage else { XCTFail("Missing image"); return [] }
    let w = cg.width, h = cg.height, scale = image.scale
    let inset = Int(7 * scale)
    let left = inline ? w - Int(56 * scale) + inset : Int(18 * scale)
    let bottom = inline ? Int(52 * scale) : h - inset
    let top = inline ? inset : h - Int(Double(w) * 0.35)
    guard left < w - inset && top < bottom && bottom <= h else { XCTFail("Cover outside row"); return [] }
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    pixels.withUnsafeMutableBytes { data in
      let ctx = CGContext(data: data.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    var samples: [UInt8] = []
    for y in stride(from: top, to: bottom, by: 12) {
      for x in stride(from: left, to: w - inset, by: 12) {
        let p = (y * w + x) * 4
        samples.append(contentsOf: pixels[p..<(p + 3)])
      }
    }
    return samples
  }
}
