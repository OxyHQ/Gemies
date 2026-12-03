import Foundation
import SwiftUI
import BloomUI
import ChatAttachments

@MainActor @objc(GemieContactBridge)
public final class GemieContactBridge: NSObject {
  @objc public static func registerContact() {
    BloomIslands.register("ChatContact") { json, emit in
      guard let contact = try? JSONDecoder().decode(Contact.self, from: Data(json.utf8)) else { return nil }
      let hold: (() -> Void)? = contact.hasHold ? { emit("hold", "null") } : nil
      return AnyView(ChatContact(
        name: contact.name, detail: contact.detail, textColor: contact.text, mutedColor: contact.textMuted,
        hasCall: contact.call != nil, hasEmail: contact.email != nil,
        avatar: {
          Avatar(nil, contact.name, initials: contact.initials,
            initialsBackground: contact.avatarBackground, initialsForeground: contact.avatarForeground)
            .size(44).accessibilityHidden(true)
        },
        action: { kind in
          if let label = kind == "call" ? contact.call : contact.email {
            ContactAction(label: label, tint: kind == "call" ? contact.accent : contact.text, wash: contact.wash,
              press: { emit(kind, "null") }, hold: hold)
          }
        }
      ).accessibilityElement(children: .contain).accessibilityLabel(contact.accessibilityLabel))
    }
  }
}

private struct Contact: Decodable {
  let name, detail, initials, accessibilityLabel: String
  let call, email: String?
  let hasHold: Bool
  let text, textMuted, accent, wash, avatarBackground, avatarForeground: BloomColor
}

private struct ContactAction: View {
  let label: String
  let tint, wash: BloomColor
  let press: () -> Void
  let hold: (() -> Void)?

  var body: some View {
    ChatContactAction(label: label, color: tint)
      .bloomBackground(wash).bloomCorner(.full)
      .contentShape(Capsule())
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label).accessibilityAddTraits(.isButton)
      .bloomOnPress(press).bloomOnLongPress(hold)
  }
}
