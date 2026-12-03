import XCTest

final class GeneralPanelTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")

  private func open(guest: Bool = false) {
    continueAfterFailure = false
    app.terminate()
    app.launch()
    app.open(URL(string: "gemies://__fixtures/general?account=\(guest ? "guest" : "member")")!)
    let panel = app.descendants(matching: .any)["compiled-GeneralSettings"].firstMatch
    XCTAssertTrue(panel.waitForExistence(timeout: 40), app.debugDescription)
    XCTAssertTrue(app.buttons["Open languages"].waitForExistence(timeout: 8))
  }

  private func tap(_ label: String) {
    let item = app.buttons[label]
    for _ in 0..<4 where !item.isHittable { app.swipeUp() }
    XCTAssertTrue(item.isHittable, app.debugDescription)
    item.tap()
  }

  private func receipt(_ value: String) {
    let text = app.descendants(matching: .any)["general-receipt"].firstMatch
    let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", value), object: text)
    XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 8), .completed)
  }

  func testGuestControlsAndIndependentChoiceEvents() {
    open(guest: true)
    for absent in ["Upgrade", "Manage limits", "Sign out"] { XCTAssertFalse(app.buttons[absent].exists) }
    tap("Open languages"); receipt("onLanguage")
    tap("Appearance"); tap("Dark"); receipt("onAppearance:dark")
    tap("Accent"); tap("Green"); receipt("onAccent:green")
    XCTAssertEqual(app.buttons["Appearance"].value as? String, "Dark")
  }

  func testAccountActionsArePassedToTheirOwners() {
    open()
    tap("Upgrade"); receipt("onPlan")
    tap("Manage limits"); receipt("onLimits")
    tap("Toggle haptics"); receipt("onHaptics")
    tap("Sign out"); receipt("onLogout")
  }
}
