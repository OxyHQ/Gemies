import BloomUI
import Foundation
import ProactiveSettings
import SwiftUI

private struct Alerts: Decodable {
  let loading, unavailable, enabled: Bool
  let errorLabel, sectionTitle, alertLabel, alertDescription, limitsLabel, limitsDescription: String
  let placeholder: BloomHostedSlot?

  @MainActor func content(onChange: @escaping (Bool) -> Void) -> some View {
    ProactiveSettings(
      loading: loading, unavailable: unavailable, errorLabel: errorLabel, sectionTitle: sectionTitle,
      alertLabel: alertLabel, alertDescription: alertDescription, limitsLabel: limitsLabel,
      limitsDescription: limitsDescription, enabled: enabled, onChange: onChange, placeholder: { placeholder }
    )
  }
}

@MainActor func registerProactiveSettings() {
  BloomIslands.register("ProactiveSettings", event: "onChange") { (alerts: Alerts, onChange: @escaping (Bool) -> Void) in
    alerts.content(onChange: onChange)
  }
}
