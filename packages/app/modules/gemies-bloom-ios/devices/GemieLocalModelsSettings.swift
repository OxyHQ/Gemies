import BloomUI
import Foundation
import LocalModelsSettings
import SwiftUI

private struct LocalModels: Decodable {
  struct Notice: Decodable {
    let id, title, detail: String
    var item: LocalRuntimeNotice { LocalRuntimeNotice(id: id, title: title, detail: detail) }
  }

  struct Row: Decodable {
    let id: String
    let valueField: BloomHostedSlot
    @MainActor var item: LocalModelRow { LocalModelRow(id: id, valueField: valueField) }
  }

  let description, consentLabel, consentHint, endpointLabel, endpointHint: String
  let nameLabel, nameHint, status, testLabel, modelsTitle, modelsHint: String
  let enabled, testing: Bool
  let notices: [Notice]
  let models: [Row]
  let endpointField, nameField: BloomHostedSlot?

  @MainActor func content(emit: @escaping (String, String) -> Void) -> some View {
    LocalModelsSettings(
      description: description, consentLabel: consentLabel, consentHint: consentHint, enabled: enabled,
      endpointLabel: endpointLabel, endpointHint: endpointHint, nameLabel: nameLabel, nameHint: nameHint,
      status: status, testLabel: testLabel, testing: testing, notices: notices.map(\.item),
      modelsTitle: modelsTitle, modelsHint: modelsHint, models: models.map(\.item),
      onConsent: { emit("onConsent", $0 ? "true" : "false") }, onTest: { emit("onTest", "null") },
      endpointField: { endpointField }, nameField: { nameField }
    )
  }
}

@MainActor func registerLocalModelsSettings() {
  BloomIslands.register("LocalModelsSettings") { json, emit in
    guard let model = try? JSONDecoder().decode(LocalModels.self, from: Data(json.utf8)) else { return nil }
    return AnyView(model.content(emit: emit))
  }
}
