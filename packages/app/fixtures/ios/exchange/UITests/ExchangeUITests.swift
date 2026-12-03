import XCTest

final class ExchangeUITests: XCTestCase {
  func testLatestMessageAuthorActionsAndAnimatedPortrait() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let last = app.staticTexts["exchange-text-m999"]
    XCTAssertTrue(last.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(last.isHittable)
    XCTAssertTrue(app.staticTexts["Today 4:01 AM"].exists)
    XCTAssertEqual(app.staticTexts["avatar"].label, "Ready")
    let author = app.buttons.matching(NSPredicate(format:"label == %@", "Mira")).allElementsBoundByIndex.first(where: { $0.isHittable })
    XCTAssertNotNil(author, app.debugDescription)
    author?.tap()
    XCTAssertEqual(app.staticTexts["last-intent"].label, "author mira-id")
    let more = app.buttons.matching(NSPredicate(format:"label == %@", "More actions")).allElementsBoundByIndex.first(where: { $0.isHittable })
    XCTAssertNotNil(more)
    more?.tap()
    app.buttons["Select"].tap()
    XCTAssertTrue(app.staticTexts["last-intent"].label.hasPrefix("select m"))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format:"label BEGINSWITH %@", "Select Message")).count > 0)
  }

  func testAddingEarlierMessagesKeepsTheReadingAnchor() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments.append("-page")
    app.launch()
    let anchor = app.staticTexts["exchange-text-m3"]
    XCTAssertTrue(anchor.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(anchor.isHittable)
    let before = anchor.frame.midY
    let button = app.buttons["Older page"]
    let enabled = expectation(for: NSPredicate(format: "enabled == true"), evaluatedWith: button)
    wait(for: [enabled], timeout: 5)
    button.tap()
    let updated = app.staticTexts["exchange-text-m0"]
    let applied = expectation(for: NSPredicate(format: "label == %@", "Page received"), evaluatedWith: updated)
    wait(for: [applied], timeout: 10)
    XCTAssertTrue(anchor.isHittable)
    XCTAssertEqual(anchor.frame.midY, before, accuracy: 2)
  }
}
