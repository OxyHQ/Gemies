import Foundation
import SwiftUI
import BloomUI
import ChatAttachments

@MainActor @objc(GemiePollBridge)
public final class GemiePollBridge: NSObject {
  @objc public static func registerPoll() {
    BloomIslands.register("ChatPoll") { json, emit in
      guard let data = try? JSONDecoder().decode(PollData.self, from: Data(json.utf8)) else { return nil }
      return AnyView(BallotPanel(data: data, vote: { id in
        guard let encoded = try? JSONEncoder().encode(id) else { return }
        emit("vote", String(decoding: encoded, as: UTF8.self))
      }, hold: GemieMessageGesture.enclosingHold(data.hasHold)))
    }
  }
}

private struct PollData: Decodable {
  let question, hint, footer, undoLabel: String
  let results, busy, hasHold: Bool
  let options: [Choice]
  let text, textMuted, rail, accent, onAccent, wash: BloomColor

  struct Choice: Decodable, Identifiable {
    let id, label: String
    let selected: Bool
    let percent: Int
  }
}

private struct BallotPanel: View {
  let data: PollData
  let vote: (String?) -> Void
  let hold: (() -> Void)?

  var body: some View {
    // Option IDs come from the authoritative ballot. A malformed historical record
    // must never trap while building the lookup.
    let byID = Dictionary(data.options.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    ChatPoll(question: data.question, hint: data.hint, optionIds: data.options.map(\.id),
      footer: data.footer, textColor: data.text, mutedColor: data.textMuted,
      hasAction: !data.undoLabel.isEmpty, choice: { id in
        if let choice = byID[id] { option(choice) }
      }, action: {
        BloomUI.Text(data.undoLabel).bloomFont(.body2).bloomWeight(.medium).bloomForeground(data.accent)
          .bloomPadding(.vertical, 7).frame(maxWidth: .infinity)
          .bloomBackground(data.wash).bloomCorner(.full)
          .accessibilityAddTraits(.isButton).accessibilityLabel(data.undoLabel)
          .accessibilityIdentifier("gemie-poll-action")
          .bloomOnPress { vote(nil) }.bloomOnLongPress(hold)
          .disabled(data.busy)
      })
  }

  @ViewBuilder private func option(_ choice: PollData.Choice) -> some View {
    let percent = min(100, max(0, choice.percent))
    let row = ChatPollChoice(label: choice.label, percentage: data.results ? "\(percent)%" : "",
      textColor: data.text, mutedColor: data.textMuted, selected: choice.selected,
      rail: data.rail, accent: data.accent, onAccent: data.onAccent,
      meter: { VoteMeter(percent: percent, rail: data.rail, accent: data.accent) })
    if data.results {
      row.accessibilityRepresentation {
        ProgressView(value: Double(percent), total: 100) { SwiftUI.Text(choice.label) }
          .accessibilityValue("\(percent)%")
      }.accessibilityIdentifier("gemie-poll-option-\(choice.id)")
    } else {
      row.contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(choice.label)
        .accessibilityAddTraits(choice.selected ? [.isSelected, .isButton] : .isButton)
        .accessibilityIdentifier("gemie-poll-option-\(choice.id)")
        .bloomOnPress { vote(choice.id) }.bloomOnLongPress(hold)
        .disabled(data.busy)
    }
  }
}

private struct VoteMeter: View {
  let percent: Int
  let rail, accent: BloomColor
  @Environment(\.bloomPalette) private var palette

  var body: some View {
    GeometryReader { geometry in
      SwiftUI.ZStack(alignment: .leading) {
        Capsule().fill(palette.color(rail))
        Capsule().fill(palette.color(accent))
          .frame(width: geometry.size.width * CGFloat(percent) / 100)
      }
    }.frame(height: 4).accessibilityHidden(true)
  }
}
