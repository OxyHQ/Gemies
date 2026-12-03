import UIKit
import XCTest

final class PollTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")

  private func open(_ renderer: String, narrow: Bool = false) {
    continueAfterFailure = false
    app.terminate()
    app.launchArguments = narrow ? ["-UIPreferredContentSizeCategoryName", UIContentSizeCategory.accessibilityExtraLarge.rawValue] : []
    app.launch()
    app.open(URL(string: "gemies://__fixtures/poll?renderer=\(renderer)&narrow=\(narrow ? 1 : 0)")!)
    let first = app.descendants(matching: .any)["gemie-poll-option-river"].firstMatch
    XCTAssertTrue(first.waitForExistence(timeout: 35), app.debugDescription)
    if renderer == "swift" { XCTAssertTrue(app.descendants(matching: .any)["compiled-poll"].firstMatch.exists) }
  }

  func testTapHoldReadOnlyResultsAndUndo() {
    open("swift")
    let river = app.buttons["Riverside"]
    let square = app.buttons["Town square"]
    let receipts = app.staticTexts["poll-receipts"]
    river.press(forDuration: 0.9)
    XCTAssertEqual(receipts.label, "0 votes, 1 holds")
    square.tap()
    XCTAssertEqual(receipts.label, "1 votes, 1 holds")
    let result = app.progressIndicators["gemie-poll-option-river"].firstMatch
    XCTAssertTrue(result.exists, app.debugDescription)
    XCTAssertEqual(result.value as? String, "67%")
    result.tap()
    XCTAssertEqual(receipts.label, "1 votes, 1 holds")
    app.buttons["Remove vote"].tap()
    XCTAssertTrue(river.isHittable)
    XCTAssertEqual(receipts.label, "2 votes, 1 holds")
  }

  func testOptionWidthsAndLargeTextMatchExistingBallot() {
    for narrow in [false, true] {
      open("fabric", narrow: narrow)
      let old = app.descendants(matching: .any)["gemie-poll-option-river"].firstMatch.frame
      open("swift", narrow: narrow)
      let current = app.descendants(matching: .any)["gemie-poll-option-river"].firstMatch.frame
      XCTAssertEqual(current.width, old.width, accuracy: 2)
      XCTAssertEqual(current.height, old.height, accuracy: 3)
    }
  }
}
