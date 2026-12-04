import XCTest

final class ContactTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")

  private func open(_ renderer: String = "swift", actions: String = "both", narrow: Bool = false) {
    continueAfterFailure = false
    app.launch()
    app.open(URL(string: "gemies://__fixtures/contact?renderer=\(renderer)&actions=\(actions)&narrow=\(narrow ? 1 : 0)")!)
    let card = app.descendants(matching: .any)[renderer == "swift" ? "compiled-contact" : "gemie-contact"].firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 40), app.debugDescription)
    XCTAssertTrue(app.staticTexts["contact-receipts"].waitForExistence(timeout: 8))
  }

  func testOnlyAvailableActionsAppearAndHoldingDoesNotDispatchThem() {
    open()
    let call = app.buttons["Call"], email = app.buttons["Email"]
    XCTAssertTrue(call.waitForExistence(timeout: 5))
    XCTAssertEqual(call.frame.width, email.frame.width, accuracy: 1)
    call.press(forDuration: 0.9)
    XCTAssertEqual(app.staticTexts["contact-receipts"].label, "0 calls, 0 emails, 1 holds")
    email.press(forDuration: 0.9)
    XCTAssertEqual(app.staticTexts["contact-receipts"].label, "0 calls, 0 emails, 2 holds")
    call.tap()
    email.tap()
    XCTAssertEqual(app.staticTexts["contact-receipts"].label, "1 calls, 1 emails, 2 holds")
    for actions in ["call", "email", "none"] {
      open(actions: actions)
      XCTAssertEqual(call.exists, actions == "call")
      XCTAssertEqual(email.exists, actions == "email")
    }
  }

  func testBothButtonsFitTheSameWidthAsTheExistingCard() {
    for narrow in [false, true] {
      open("fabric", narrow: narrow)
      let original = app.buttons["Email"].frame
      open(narrow: narrow)
      let current = app.buttons["Email"].frame
      XCTAssertEqual(original.width, current.width, accuracy: 2)
      XCTAssertEqual(original.height, current.height, accuracy: 3)
      XCTAssertTrue(app.buttons["Call"].isHittable)
    }
  }
}
