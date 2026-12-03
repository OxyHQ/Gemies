import XCTest

final class ShelfProbeTests: XCTestCase {
  struct Sample: Encodable {
    let renderer, mount: String
    let timeToCoverMs, timeToPressMs: Double
  }

  let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")
  private func launcher(_ renderer: String) {
    app.terminate()
    app.open(URL(string: "gemies://__fixtures/skills?launcher=1&renderer=\(renderer)")!)
    XCTAssertTrue(app.buttons["Open catalogue"].waitForExistence(timeout: 40), app.debugDescription)
  }
  private func sample(_ renderer: String, mount: String) -> Sample {
    let begin = ProcessInfo.processInfo.systemUptime
    app.buttons["Open catalogue"].tap()
    let book = app.buttons["Skill 0"]
    XCTAssertTrue(book.waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertTrue(book.isHittable)
    let visible = ProcessInfo.processInfo.systemUptime
    book.tap()
    XCTAssertTrue(app.staticTexts["tool-0"].waitForExistence(timeout: 10), app.debugDescription)
    let pressed = ProcessInfo.processInfo.systemUptime
    let marker = app.scrollViews["compiled-shelf-official"]
    XCTAssertEqual(marker.exists, renderer == "compiled", app.debugDescription)
    return Sample(renderer:renderer, mount:mount, timeToCoverMs:(visible-begin)*1000,
                  timeToPressMs:(pressed-begin)*1000)
  }
  func testInstalledReleaseCatalogueComparison() throws {
    continueAfterFailure = false
    var measurements: [Sample] = []
    for iteration in 0..<3 {
      for renderer in iteration.isMultiple(of:2) ? ["current", "compiled"] : ["compiled", "current"] {
        launcher(renderer)
        measurements.append(sample(renderer, mount: "first"))
        if iteration == 0 {
          let capture = XCTAttachment(screenshot:app.screenshot())
          capture.name = "first-\(renderer)"
          capture.lifetime = .keepAlways
          add(capture)
        }
        app.buttons["Close catalogue"].tap()
        measurements.append(sample(renderer, mount: "warm"))
      }
    }
    let attachment = XCTAttachment(data:try JSONEncoder().encode(measurements), uniformTypeIdentifier:"public.json")
    attachment.name = "catalogue-response.json"
    attachment.lifetime = .keepAlways
    add(attachment)
  }
  private func exerciseScroll(_ renderer: String) {
    continueAfterFailure = false
    launcher(renderer)
    _ = sample(renderer, mount: "first")
    let cover = app.buttons["Skill 0"]
    let y = cover.frame.midY
    let start = app.coordinate(withNormalizedOffset: .zero)
    let from = start.withOffset(CGVector(dx:app.frame.maxX-30,dy:y))
    let to = start.withOffset(CGVector(dx:30,dy:y))
    let options = XCTMeasureOptions()
    options.iterationCount = 4
    measure(metrics:[XCTOSSignpostMetric.scrollingAndDecelerationMetric, XCTCPUMetric(application:app)], options:options) {
      from.press(forDuration:0.15, thenDragTo:to)
    }
    XCTAssertFalse(cover.exists && cover.isHittable)
  }
  func testCurrentScrolling() { exerciseScroll("current") }
  func testCompiledScrolling() { exerciseScroll("compiled") }
}
