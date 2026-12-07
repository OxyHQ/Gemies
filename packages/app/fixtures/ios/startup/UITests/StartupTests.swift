import XCTest

final class StartupTests: XCTestCase {
  func testSignedOutHomeOpensTheAccountDialog() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")
    XCTAssertNotEqual(app.state, .notRunning, "The installed release exited before we could inspect its home screen.")
    app.activate()
    let welcome = app.buttons["Get started"].firstMatch
    let ready = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "exists == true AND hittable == true"),
      object: welcome
    )
    let result = XCTWaiter.wait(for: [ready], timeout: 45)
    let capture = XCTAttachment(screenshot: app.screenshot())
    capture.name = "Signed-out home"
    capture.lifetime = .keepAlways
    add(capture)
    XCTAssertEqual(result, .completed, app.debugDescription)
    XCTAssertFalse(app.alerts.firstMatch.exists, "An alert obscured the signed-out welcome: \(app.debugDescription)")
    welcome.tap()
    let signup = app.buttons["create-account-link"]
    XCTAssertTrue(signup.waitForExistence(timeout: 30), app.debugDescription)
    XCTAssertTrue(signup.isHittable, app.debugDescription)
    signup.tap()
    let handle = app.textFields["signup-username"]
    XCTAssertTrue(handle.waitForExistence(timeout: 15), app.debugDescription)
    let back = app.buttons["back-to-sign-in"]
    XCTAssertTrue(back.isHittable, app.debugDescription)
    back.tap()
    let identifier = app.textFields["signin-identifier"]
    XCTAssertTrue(identifier.waitForExistence(timeout: 15), app.debugDescription)
    identifier.tap()
    identifier.typeText("probe")
    XCTAssertEqual(identifier.value as? String, "probe")
  }
}
