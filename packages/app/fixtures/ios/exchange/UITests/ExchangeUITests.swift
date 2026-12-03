import XCTest
import Vision

final class ExchangeUITests: XCTestCase {
  func testLatestMessageAuthorActionsAndAnimatedPortrait() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let last = app.staticTexts["exchange-text-m999"]
    XCTAssertTrue(last.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(last.isHittable)
    let image = try XCTUnwrap(app.collectionViews["exchange-history"].screenshot().image.cgImage)
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    text.recognitionLanguages = ["en-US"]
    try VNImageRequestHandler(cgImage: image).perform([text])
    let visibleLines = (text.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    XCTAssertTrue(visibleLines.contains { $0.localizedCaseInsensitiveContains("Message ") }, visibleLines.description)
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
    let applied = expectation(for: NSPredicate(format: "label == %@", "Page received"), evaluatedWith: anchor)
    wait(for: [applied], timeout: 10)
    XCTAssertTrue(anchor.isHittable)
    XCTAssertEqual(anchor.frame.midY, before, accuracy: 2)
    let history = app.collectionViews["exchange-history"]
    let from = history.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.22))
    let to = history.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.83))
    from.press(forDuration: 0.15, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.45)
    let earlier = history.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@", "exchange-text-m-"))
    XCTAssertTrue(earlier.allElementsBoundByIndex.contains { $0.isHittable }, history.debugDescription)
  }
}
