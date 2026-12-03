import SwiftUI
import Foundation
import BloomUI

@main struct ExchangeCheck: App {
  init() { GemieExchangeBridge.registerViewport() }
  var body: some Scene { WindowGroup { ReaderCheck() } }
}

private struct ReaderCheck: View {
  static let paging = ProcessInfo.processInfo.arguments.contains("-page")
  @State private var start = 0
  @State private var selected: [String] = []
  @State private var last = "none"
  @State private var older = false
  @State private var receivedLoop = false

  @State private var payload: String

  init() {
    _payload = State(initialValue: Self.makePayload(start: 0, selected: [], paging: Self.paging))
  }

  static func makePayload(start: Int, selected: [String], paging: Bool) -> String {
    let paths: [[String: Any]] = [["d":"M0 20L10 0L20 20Z", "fill":4294934528, "fillOpacity":1, "opacity":1]]
    let portrait: [String: Any] = ["key":"mira", "canLoop":true, "firstFrame":["revision":1,"viewBox":[0,0,20,20],"opacity":1,"paths":paths]]
    let rows: [[String: Any]] = (start..<1000).map { i in
      ["id":"m\(i)", "text": i == 0 && start < 0 ? "Page received" : "Message \(i)", "day": i == 999 ? "Today 4:01 AM" : "",
       "author":"Mira","authorId":"mira-id","mine":false,"continues":false,
       "canCopy":true,"quote":"","quoteId":""]
    }
    var value: [String: Any] = ["viewportId":"fixture","rows":rows,"portraits":["mira-id":portrait],
      "selectedIds":selected,"labels":["actions":"More actions","copy":"Copy","select":"Select","preview":"Select {text}"],
      "canOpenAuthor":true,"reducedMotion":false]
    if paging {
      value["oldestPageKey"] = start == 0 ? "previous" : nil
      value["initialPosition"] = ["id":"m3","offset":0,"atEnd":false]
    }
    let bytes = try! JSONSerialization.data(withJSONObject: value, options:[.sortedKeys])
    return String(decoding:bytes, as:UTF8.self)
  }

  var body: some View {
    SwiftUI.VStack {
      SwiftUI.HStack {
        SwiftUI.Text(last).accessibilityIdentifier("last-intent")
        SwiftUI.Text(receivedLoop ? "Ready" : "Waiting").accessibilityIdentifier("avatar")
        SwiftUI.Button("Older page") { start = -50 }.disabled(!older)
      }
      BloomIslandRoot(name:"ExchangeViewport",props:payload,scheme:"light") { name, json in
        guard let value = try? JSONDecoder().decode([String:String].self, from:Data(json.utf8)), let id = value["id"] else { return }
        switch name {
        case "author", "copy": last = "\(name) \(id)"
        case "select": selected = selected.contains(id) ? [] : [id]; last = "\(name) \(id)"
        case "older": older = true
        case "needLoop":
          // Hand a real two-frame opaque SVG path track through the same API as the app.
          let tracks = #"{"duration":0.2,"length":2,"viewBox":[0,0,20,20],"paths":[{"d":["M0 20L10 0L20 20Z","M0 16L12 0L20 20Z"],"fill":4294934528,"fillOpacity":1,"opacity":[1,1]}]}"#
          GemieExchangeBridge.deliver(to:"fixture",key:id,json:tracks)
          receivedLoop = true
        case "unsupported": last = "unsupported"
        default: break
        }
      }
    }
    .onChange(of: start) { _ in payload = Self.makePayload(start: start, selected: selected, paging: Self.paging) }
    .onChange(of: selected) { _ in payload = Self.makePayload(start: start, selected: selected, paging: Self.paging) }
  }
}
