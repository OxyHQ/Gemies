import Foundation
import SwiftUI
import BloomUI
import GeneralSettings

private struct General: Decodable {
  struct Selection: Decodable {
    struct Choice: Decodable { let value, label: String }
    let label, value: String
    let choices: [Choice]
    var preference: GeneralSelectPreference {
      GeneralSelectPreference(label: label, value: value,
        choices: choices.map { GeneralSettingChoice(value: $0.value, label: $0.label) })
    }
  }

  let limitsLabel, manageLimits, appLabel, languageLabel, languageDescription, languages: String
  let creditBalance: String?
  let appearance, accent: Selection
  let hapticsLabel, logoutLabel: String
  let hapticsDescription: String?
  let plan, logoutControl: BloomHostedSlot?
  let hapticsControl: BloomHostedSlot

  @MainActor func content(emit: @escaping (String, String) -> Void) -> some View {
    func select(_ name: String, _ value: String) {
      guard let data = try? JSONEncoder().encode(value) else { return }
      emit(name, String(decoding: data, as: UTF8.self))
    }
    return GeneralSettings(
      limitsLabel: limitsLabel, creditBalance: creditBalance, manageLimits: manageLimits,
      onLimits: { emit("onLimits", "null") }, appLabel: appLabel, languageLabel: languageLabel,
      languageDescription: languageDescription, languages: languages,
      onLanguage: { emit("onLanguage", "null") }, appearance: appearance.preference,
      onAppearance: { select("onAppearance", $0) }, accent: accent.preference,
      onAccent: { select("onAccent", $0) }, hapticsLabel: hapticsLabel,
      hapticsDescription: hapticsDescription, logoutLabel: logoutLabel,
      plan: { plan }, hapticsControl: { hapticsControl }, logoutControl: { logoutControl }
    )
  }
}

@MainActor func registerGeneralSettings() {
  BloomIslands.register("GeneralSettings") { json, emit in
    guard let settings = try? JSONDecoder().decode(General.self, from: Data(json.utf8)) else { return nil }
    return AnyView(settings.content(emit: emit))
  }
}
