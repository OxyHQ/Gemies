import Foundation
import SwiftUI
import BloomUI
import DevicesOverview
import DeviceDetails

@MainActor @objc(GemieDeviceSettings)
public final class GemieDeviceSettings: NSObject {
  @objc @discardableResult public static func registerPanels() -> [String] {
    BloomIslands.register("DevicesOverview") { json, emit in
      guard let data = try? JSONDecoder().decode(Overview.self, from: Data(json.utf8)) else { return nil }
      return AnyView(data.content(emit))
    }
    BloomIslands.register("DeviceDetails") { json, emit in
      guard let data = try? JSONDecoder().decode(Details.self, from: Data(json.utf8)) else { return nil }
      return AnyView(data.content(emit))
    }
    registerProactiveSettings()
    registerPersonalizationSettings()
    registerGeneralSettings()
    registerLocalModelsSettings()
    return BloomIslands.registered
  }
}

private typealias Event = (String, String) -> Void
private func send(_ name: String, _ value: Any, to emit: Event) {
  guard let bytes = try? JSONSerialization.data(withJSONObject:value, options:.fragmentsAllowed) else { return }
  emit(name, String(decoding:bytes, as:UTF8.self))
}

private struct Phone: Decodable {
  let id, name, os: String
  let icon: BloomHostedSlot
  @MainActor var row: PhoneRow { PhoneRow(id:id, name:name, os:os, icon:icon) }
}

private struct Overview: Decodable {
  let thisDevice, paired, connectLabel, connectDescription, loadFailedLabel, retryLabel, emptyLabel, emptyDescription: String
  let isNative, localLoading, connectDisabled, loading, loadFailed: Bool
  let localPhone: Phone?
  let otherDevices: [Phone]
  let placeholder: BloomHostedSlot
  let feedback: BloomHostedSlot?
  @MainActor func content(_ event: @escaping Event) -> some View {
    DevicesOverview(thisDevice:thisDevice, paired:paired, isNative:isNative, localPhone:localPhone?.row, localLoading:localLoading,
      connectLabel:connectLabel, connectDescription:connectDescription, connectDisabled:connectDisabled,
      otherDevices:otherDevices.map(\.row), loading:loading, loadFailed:loadFailed, loadFailedLabel:loadFailedLabel,
      retryLabel:retryLabel, emptyLabel:emptyLabel, emptyDescription:emptyDescription,
      onOpen:{ send("open", $0, to:event) }, onConnect:{ event("connect","null") }, onRetry:{ event("retry","null") },
      placeholder:{ placeholder }, feedback:{ feedback })
  }
}

private struct Details: Decodable {
  struct Info: Decodable { let label, value: String }
  struct Grant: Decodable { let id, label: String; let avatar: BloomHostedSlot; let enabled: Bool }
  struct Permission: Decodable { let id, label, detail: String; let enabled: Bool }
  let name, permissionsTitle, agentsTitle, noAgents, disconnectLabel: String
  let editable, busy: Bool
  let info: [Info], agents: [Grant], permissions: [Permission]
  let back, note: BloomHostedSlot
  let feedback: BloomHostedSlot?
  @MainActor func content(_ event: @escaping Event) -> some View {
    DeviceDetails(name:name, info:info.map { DeviceInfoRow(label:$0.label, value:$0.value) },
      permissionsTitle:permissionsTitle, permissions:permissions.map { DevicePermissionRow(id:$0.id,label:$0.label,detail:$0.detail,enabled:$0.enabled) },
      agentsTitle:agentsTitle, agents:agents.map { AgentGrantRow(id:$0.id,label:$0.label,avatar:$0.avatar,enabled:$0.enabled) },
      noAgents:noAgents, editable:editable, disconnectLabel:disconnectLabel, busy:busy,
      onPermission:{ send("permission", [$0,$1] as [Any], to:event) }, onAgent:{ send("agent", [$0,$1] as [Any], to:event) },
      onDisconnect:{ event("disconnect","null") }, back:{ back }, note:{ note }, feedback:{ feedback })
  }
}
