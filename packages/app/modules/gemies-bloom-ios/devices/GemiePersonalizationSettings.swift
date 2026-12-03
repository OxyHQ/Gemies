import BloomUI
import Foundation
import PersonalizationSettings

private struct Preferences: Decodable {
  struct Row: Decodable {
    struct Choice: Decodable {
      let value, label: String
    }
    let id, title, description, value: String
    let choices: [Choice]

    var preference: PersonalizationPreference {
      PersonalizationPreference(
        id: id, title: title, description: description, value: value,
        choices: choices.map { PreferenceChoice(value: $0.value, label: $0.label) }
      )
    }
  }
  let rows: [Row]
}

private struct ChoiceChange: Encodable {
  let id, value: String
}

@MainActor func registerPersonalizationSettings() {
  BloomIslands.register("PersonalizationSettings", event: "onChange") {
    (preferences: Preferences, change: @escaping (ChoiceChange) -> Void) in
    PersonalizationSettings(rows: preferences.rows.map(\.preference)) { id, value in
      change(ChoiceChange(id: id, value: value))
    }
  }
}
