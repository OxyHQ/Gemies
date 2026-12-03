import XCTest

final class DevicePanelTests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "ai.gemies.app")
  private func open(_ options: String = "", contentSize: String? = nil) {
    continueAfterFailure = false
    app.terminate()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    if let contentSize {
      app.launchArguments += ["-UIPreferredContentSizeCategoryName", contentSize]
    }
    app.launch()
    app.open(URL(string: "gemies://__fixtures/devices" + options)!)
    XCTAssertTrue(app.descendants(matching:.any)["compiled-DevicesOverview"].waitForExistence(timeout:40), app.debugDescription)
  }
  private func reveal(_ element: XCUIElement) {
    for _ in 0..<7 {
      if element.exists && element.isHittable { return }
      app.swipeUp()
    }
    XCTFail("Control missing: \(element), \(app.debugDescription)")
  }
  private func goBack() {
    let back = app.buttons["Back"]
    for _ in 0..<7 {
      if back.isHittable { break }
      app.swipeDown()
    }
    back.tap()
    XCTAssertTrue(app.buttons["Pixel de prueba"].waitForExistence(timeout:7), app.debugDescription)
  }

  func testLocalGrantAndRemoteReadOnlyDevice() {
    open()
    app.buttons["Pixel de prueba"].tap()
    XCTAssertTrue(app.descendants(matching:.any)["compiled-DeviceDetails"].waitForExistence(timeout:8))
    let contacts = app.switches["Contacts"]
    reveal(contacts)
    XCTAssertTrue(contacts.isEnabled)
    contacts.tap()
    let enabled = NSPredicate(format: "value == '1'")
    expectation(for:enabled, evaluatedWith:contacts)
    waitForExpectations(timeout:6)
    let agent = app.switches["Pepe"]
    reveal(agent)
    agent.tap()
    expectation(for:enabled, evaluatedWith:agent)
    waitForExpectations(timeout:6)
    goBack()
    app.buttons["iPad"].tap()
    let remote = app.switches["Contacts"]
    reveal(remote)
    XCTAssertFalse(remote.isEnabled)
    let disconnect = app.buttons["Disconnect device"]
    reveal(disconnect)
    disconnect.tap()
    XCTAssertTrue(app.staticTexts["Disconnect iPad?"].waitForExistence(timeout:6))
    app.buttons["Cancel"].tap()
    goBack()
    XCTAssertTrue(app.buttons["iPad"].exists)
  }

  func testAccessibleTypeCanReachTheSamePhoneActions() {
    func controls(_ category: String) -> Double {
      open(contentSize:category)
      let local = app.buttons["Pixel de prueba"]
      let paired = app.buttons["iPad"]
      XCTAssertTrue(local.isHittable)
      XCTAssertTrue(paired.exists)
      let height = local.frame.height
      local.tap()
      let grant = app.switches["Phone calls"]
      reveal(grant)
      XCTAssertTrue(grant.isEnabled)
      return height
    }
    let regular = controls("UICTContentSizeCategoryL")
    let large = controls("UICTContentSizeCategoryAccessibilityXXXL")
    XCTAssertGreaterThan(large, regular, "The content-sized panel should grow with the system font.")
  }

  func testDeniedConsentLeavesTheGrantOffAndRetainsTheOriginalAction() {
    open("?deny=contacts")
    app.buttons["Pixel de prueba"].tap()
    let contacts = app.switches["Contacts"]
    reveal(contacts)
    contacts.tap()
    let settings = app.buttons["Open system settings"]
    reveal(settings)
    XCTAssertTrue(settings.isEnabled)
    // A denied system grant never reaches the device's updateAccess callback.
    XCTAssertEqual(contacts.value as? String, "0")
  }
}
