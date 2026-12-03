import Foundation
import SwiftUI
import Bloom
import BloomUI
import ExchangePresentation

struct ExchangeLabels: Decodable, Sendable, Equatable {
  let actions, copy, select, preview: String
}
struct ExchangePosition: Codable, Sendable, Equatable {
  let id: String
  let offset: Double
  let atEnd: Bool
}
struct ExchangePortrait: Decodable, Sendable {
  let key: String
  let firstFrame: BloomVectorPortrait
  let canLoop: Bool
}
final class ExchangeSnapshot: Decodable, Sendable {
  let viewportId: String
  let rows: [ExchangeRow]
  let portraits: [String: ExchangePortrait]
  let selectedIds: Set<String>
  let labels: ExchangeLabels
  let canOpenAuthor, reducedMotion: Bool
  let initialPosition: ExchangePosition?
  let oldestPageKey: String?
}

@MainActor @objc(GemieExchangeBridge)
public final class GemieExchangeBridge: NSObject {
  private static let hosts = NSMapTable<NSString, ExchangeReader>.strongToWeakObjects()
  @objc public static func registerViewport() {
    BloomIslands.register("ExchangeViewport") { payload, emit in
      AnyView(ExchangeSurface(payload: payload, emit: emit))
    }
  }

  static func attach(_ reader: ExchangeReader, id: String) {
    hosts.setObject(reader, forKey: id as NSString)
  }

  @objc(setSelectionIn:ids:) public static func setSelection(in id: String, ids: [String]) {
    hosts.object(forKey: id as NSString)?.select(Set(ids))
  }

  @objc(deliverTo:key:json:) public static func deliver(to id: String, key: String, json: String?) {
    hosts.object(forKey: id as NSString)?.deliver(key: key, json: json)
  }
}

/// Retains the last usable page while its successor is decoded away from the main actor.
private struct ExchangeSurface: View {
  let payload: String
  let emit: (String, String) -> Void
  @StateObject private var reader = ExchangeReader()
  @Environment(\.bloomPalette) private var palette
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    // A Group forwards lifecycle modifiers to its children. Before the first page there
    // is no child, so attach the decoding task to the persistent viewport itself.
    SwiftUI.ZStack {
      SwiftUI.Color.clear.accessibilityHidden(true)
      #if os(iOS)
      if let snapshot = reader.snapshot {
        ExchangeCollection(snapshot: snapshot, selected: reader.selected, reader: reader, palette: palette, scheme: scheme)
      }
      #endif
    }.task(id: payload) {
      reader.emit = emit
      let bytes = Data(payload.utf8)
      let result = await Task.detached(priority: .userInitiated) {
        try? JSONDecoder().decode(ExchangeSnapshot.self, from: bytes)
      }.value
      guard !Task.isCancelled else { return }
      guard let result else { reader.send("unsupported", id: ""); return }
      reader.accept(result)
    }
  }
}

@MainActor final class ExchangeReader: ObservableObject {
  @Published private(set) var snapshot: ExchangeSnapshot?
  @Published private(set) var selected: Set<String> = []

  func select(_ ids: Set<String>) {
    if selected != ids { selected = ids }
  }

  var emit: (String, String) -> Void = { _, _ in }
  private var slots: [String: PortraitSlot] = [:]

  func accept(_ value: ExchangeSnapshot) {
    let first = snapshot?.viewportId != value.viewportId
    if first {
      GemieExchangeBridge.attach(self, id: value.viewportId)
      select(value.selectedIds)
    }
    let retained = Set(value.portraits.values.map(\.key))
    for key in slots.keys where !retained.contains(key) { slots.removeValue(forKey: key) }
    for portrait in value.portraits.values where slots[portrait.key] == nil {
      slots[portrait.key] = PortraitSlot(portrait)
    }
    snapshot = value
    if first { send("ready", id: value.viewportId) }
  }

  func slot(_ key: String) -> PortraitSlot? { slots[key] }

  func send(_ name: String, id: String) { encode(name, ["id": id]) }
  func position(_ value: ExchangePosition) { encode("position", value) }
  private func encode<T: Encodable>(_ event: String, _ value: T) {
    guard let bytes = try? JSONEncoder().encode(value) else { return }
    emit(event, String(decoding: bytes, as: UTF8.self))
  }

  func deliver(key: String, json: String?) {
    guard let slot = slots[key], slot.requested else { return }
    guard let json else { send("unsupported", id: key); return }
    Task {
      let loop = await Task.detached {
        try? JSONDecoder().decode(BloomVectorPortrait.self, from: Data(json.utf8))
      }.value
      guard slots[key] === slot, slot.requested else { return }
      guard let loop else { send("unsupported", id: key); return }
      slot.loop = loop
      slot.requested = false
    }
  }

  func observe(_ slot: PortraitSlot, start: Bool) {
    if start {
      slot.viewers += 1
      if slot.loop == nil, !slot.requested {
        slot.requested = true
        send("needLoop", id: slot.portrait.key)
      }
    } else {
      slot.viewers = max(0, slot.viewers - 1)
      // Row reuse can move a visible portrait to another cell in the same layout pass.
      Task { @MainActor in
        guard slot.viewers == 0, slot.requested, slot.loop == nil else { return }
        slot.requested = false
        send("cancelLoop", id: slot.portrait.key)
      }
    }
  }
}

@MainActor final class PortraitSlot: ObservableObject {
  let portrait: ExchangePortrait
  let epoch = Date()
  @Published var loop: BloomVectorPortrait?
  var requested = false
  var viewers = 0
  init(_ portrait: ExchangePortrait) { self.portrait = portrait }
}

struct ExchangeAvatar: View {
  @ObservedObject var slot: PortraitSlot
  let reader: ExchangeReader
  let animate: Bool

  var body: some View {
    let moving = animate && slot.portrait.canLoop
    BloomVectorPortraitView(moving ? slot.loop ?? slot.portrait.firstFrame : slot.portrait.firstFrame,
      animate: moving && slot.loop != nil, epoch: slot.epoch)
      .frame(width: 20, height: 20)
      .task(id: moving) {
        guard moving else { return }
        reader.observe(slot, start: true)
        await Task.cancellation
        reader.observe(slot, start: false)
      }
  }
}
