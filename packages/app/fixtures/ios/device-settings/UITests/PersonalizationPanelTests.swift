import XCTest

final class PersonalizationPanelTests: XCTestCase {
  func testChangesOnlyTheTappedPreferenceAndCanRestoreAnEmptyValue() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")
    app.launch()
    app.open(URL(string: "gemies://__fixtures/personalization")!)
    let panel = app.descendants(matching: .any)["compiled-PersonalizationSettings"].firstMatch
    XCTAssertTrue(panel.waitForExistence(timeout: 40), app.debugDescription)

    let language = app.buttons["Language"]
    let length = app.buttons["Response length"]
    func select(_ choice: String, on field: XCUIElement) {
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      XCTAssertTrue(field.isHittable)
      XCTAssertGreaterThanOrEqual(field.frame.height, 44)
      field.tap()
      let option = app.buttons[choice]
      XCTAssertTrue(option.waitForExistence(timeout: 6), app.debugDescription)
      option.tap()
      let updated = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "value == %@ AND hittable == true", choice), object: field)
      XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 8), .completed)
    }

    select("Español", on: language)
    XCTAssertEqual(length.value as? String, "Automatic")
    select("Short", on: length)
    select("Automatic", on: language)
    XCTAssertEqual(length.value as? String, "Short")
  }
}
