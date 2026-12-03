import XCTest

final class CallUITests: XCTestCase {
  func testOutgoingCallThroughTheCompiledBody() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let status = app.staticTexts["gemie-call-screen-status"]
    XCTAssertTrue(status.waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertEqual(status.label, "Calling…")
    let mute = app.buttons["Mute microphone"]
    let output = app.buttons["Disable audio"]
    let end = app.buttons["End call"]
    XCTAssertFalse(mute.isEnabled)
    XCTAssertFalse(output.isEnabled)
    XCTAssertTrue(end.isEnabled)
    for button in [output, end, mute] {
      XCTAssertEqual(button.frame.width, 76, accuracy: 1)
      XCTAssertEqual(button.frame.height, 76, accuracy: 1)
      XCTAssertEqual(button.frame.midY, end.frame.midY, accuracy: 1)
    }
    app.buttons["Connect"].tap()
    XCTAssertEqual(status.label, "00:03")
    XCTAssertTrue(mute.isEnabled)
    mute.tap()
    XCTAssertTrue(app.buttons["Unmute microphone"].isSelected)
    output.tap()
    XCTAssertTrue(app.buttons["Enable audio"].isSelected)
    // The phone glyph is smaller than its circle. The whole face ends the call.
    end.coordinate(withNormalizedOffset: CGVector(dx: 0.23, dy: 0.5)).tap()
    XCTAssertTrue(app.staticTexts["Call ended"].waitForExistence(timeout: 5))
  }
}
