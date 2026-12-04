import XCTest

final class LocationTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")
  private func open(_ renderer: String, narrow: Bool = false, large: Bool = false) {
    continueAfterFailure = false
    app.terminate()
    app.launchArguments = large ? ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXL"] : []
    app.launch()
    app.open(URL(string: "gemies://__fixtures/location?renderer=\(renderer)&narrow=\(narrow ? 1 : 0)")!)
    XCTAssertTrue(app.buttons["Incoming destination"].waitForExistence(timeout: 35), app.debugDescription)
    if renderer == "swift" {
      XCTAssertTrue(app.descendants(matching: .any)["compiled-location"].firstMatch.exists)
    }
  }

  func testBothGesturesReachOnlyTheirOwnMessageAction() {
    open("swift")
    let first = app.buttons["Incoming destination"], second = app.buttons["Outgoing destination"]
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Incoming destination")).count, 1)
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Outgoing destination")).count, 1)
    XCTAssertTrue(first.isHittable)
    XCTAssertTrue(second.isHittable)
    first.press(forDuration: 0.9)
    XCTAssertEqual(app.staticTexts["location-receipts"].label, "0 opens, 1 holds")
    second.tap()
    XCTAssertEqual(app.staticTexts["location-receipts"].label, "1 opens, 1 holds")
  }

  func testMeasuredMapMatchesTheExistingMessageAtBothWidths() {
    var regularTitle: CGFloat = 0
    for narrow in [false, true] {
      open("fabric", narrow: narrow, large: narrow)
      let original = app.buttons["Incoming destination"].frame
      let originalTitle = app.staticTexts["Riverside"].firstMatch.frame.height
      open("swift", narrow: narrow, large: narrow)
      let compiled = app.buttons["Incoming destination"].frame
      XCTAssertEqual(compiled.width, original.width, accuracy: 2)
      XCTAssertEqual(compiled.height, original.height, accuracy: 2)
      XCTAssertEqual(compiled.height, 100, accuracy: 2)
      let title = app.staticTexts["Riverside"].firstMatch
      XCTAssertTrue(title.isHittable)
      XCTAssertEqual(title.frame.height, originalTitle, accuracy: 4)
      if narrow { XCTAssertGreaterThan(title.frame.height, regularTitle) } else { regularTitle = title.frame.height }
    }
  }
}
