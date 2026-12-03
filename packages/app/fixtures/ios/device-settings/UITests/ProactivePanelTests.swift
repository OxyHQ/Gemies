import XCTest

final class ProactivePanelTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")

  private func open(state: String = "ready", category: String = "UICTContentSizeCategoryL") -> XCUIElement {
    continueAfterFailure = false
    app.terminate()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US",
                           "-UIPreferredContentSizeCategoryName", category]
    app.launch()
    app.open(URL(string: "gemies://__fixtures/memory?section=proactive&state=\(state)")!)
    let panel = app.descendants(matching: .any)["compiled-ProactiveSettings"].firstMatch
    XCTAssertTrue(panel.waitForExistence(timeout: 40), app.debugDescription)
    let measured = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in panel.frame.height > 0 && panel.frame.width > 0 },
      object: nil
    )
    XCTAssertEqual(XCTWaiter.wait(for: [measured], timeout: 10), .completed)
    return panel
  }

  func testSwitchUpdatesTheOwningPreferencesAndTextRemainsReachable() {
    let height = open().frame.height
    let toggle = app.switches["Tell me about important emails"]
    XCTAssertTrue(toggle.waitForExistence(timeout: 6))
    XCTAssertTrue(toggle.isHittable)
    XCTAssertEqual(toggle.value as? String, "1")
    toggle.tap()
    let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == '0'"), object: toggle)
    XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 5), .completed)
    toggle.tap()
    let restored = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == '1'"), object: toggle)
    XCTAssertEqual(XCTWaiter.wait(for: [restored], timeout: 5), .completed)

    let expanded = open(category: "UICTContentSizeCategoryAccessibilityXXL")
    XCTAssertGreaterThan(expanded.frame.height, height)
    let limits = app.staticTexts["They never pester you"]
    for _ in 0..<6 where !limits.isHittable { app.swipeUp() }
    XCTAssertTrue(limits.isHittable)
  }

  func testLoadingAndUnavailableStatesHaveContentAndNoSwitch() {
    _ = open(state: "loading")
    XCTAssertFalse(app.switches["Tell me about important emails"].exists)
    _ = open(state: "error")
    XCTAssertTrue(app.staticTexts["Could not load these settings."].waitForExistence(timeout: 6))
    XCTAssertFalse(app.switches["Tell me about important emails"].exists)
  }
}
