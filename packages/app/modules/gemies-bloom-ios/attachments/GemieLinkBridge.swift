import Foundation
import SwiftUI
import BloomUI
import ChatAttachments

@MainActor @objc(GemieLinkBridge)
public final class GemieLinkBridge: NSObject {
  @objc public static func registerLink() -> Bool {
    #if BLOOM_HAS_MESSAGE_LINK
    BloomIslands.register("MessageLinkContent") { json, _ in
      guard let link = try? JSONDecoder().decode(LinkBody.self, from: Data(json.utf8)) else { return nil }
      return AnyView(MessageLinkContent(site: link.site, heading: link.heading, detail: link.detail,
        textColor: link.textColor, mutedColor: link.mutedColor, accent: link.accent,
        hasCover: link.hasCover, inline: link.inline, cover: {
          GeometryReader { bounds in
            BloomHostedSlot(index: 0, width: bounds.size.width, height: bounds.size.height)
          }.bloomFrame(width: .full, height: .full)
        }).accessibilityHidden(true))
    }
    return true
    #else
    return false
    #endif
  }
}

#if BLOOM_HAS_MESSAGE_LINK
private struct LinkBody: Decodable {
  let site, heading, detail: String
  let textColor, mutedColor, accent: BloomColor
  let hasCover, inline: Bool
}
#endif
