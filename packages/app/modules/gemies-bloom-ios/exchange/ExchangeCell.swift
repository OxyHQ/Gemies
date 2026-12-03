#if os(iOS)
import SwiftUI
import UIKit
import BloomUI
import ExchangePresentation

struct ExchangeCell: View {
  let row: ExchangeRow
  let maxBubble: CGFloat
  let selecting, selected, canOpenAuthor, reducedMotion: Bool
  let labels: ExchangeLabels
  let slot: PortraitSlot?
  let reader: ExchangeReader
  @Environment(\.bloomPalette) private var palette
  @State private var showingActions = false

  var body: some View {
    ExchangeBubble(row: row, maxBubbleWidth: maxBubble, selecting: selecting, authorEnabled: canOpenAuthor,
      onAuthor: { reader.send("author", id: row.authorId) },
      onActions: { showingActions = true },
      onSelect: { reader.send("select", id: row.id) },
      onQuote: {},  // The shared eligibility check reserves rich replies for the full thread.
      fittedText: {
        ExchangeText(text: row.text, width: max(1, maxBubble - 24), color: UIColor(palette.color(row.mine ? .onPrimary : .foreground)))
          .accessibilityIdentifier("exchange-text-\(row.id)")
      }, avatar: {
        if let slot { ExchangeAvatar(slot: slot, reader: reader, animate: !reducedMotion) }
      }, selectionControl: {
        SwiftUI.Button { reader.send("select", id: row.id) } label: {
          SwiftUI.Image(systemName: selected ? "checkmark.circle.fill" : "circle")
            .font(.system(size: 22)).foregroundStyle(palette.color(selected ? .primary : .muted))
            .frame(width: 24, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(labels.preview.replacingOccurrences(of: "{text}", with: row.text))
        .accessibilityAddTraits(selected ? .isSelected : [])
      }, actionsControl: {
        SwiftUI.Menu {
          actionButtons
        } label: {
          SwiftUI.Image(systemName: "ellipsis").frame(width: 44, height: 44)
            .contentShape(Rectangle()).foregroundStyle(palette.color(.muted))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(labels.actions)
      })
      .confirmationDialog(labels.actions, isPresented: $showingActions) { actionButtons }
  }

  @ViewBuilder private var actionButtons: some View {
    if row.canCopy { SwiftUI.Button(labels.copy) { reader.send("copy", id: row.id) } }
    SwiftUI.Button(labels.select) { reader.send("select", id: row.id) }
  }
}

/// The label and measurement share the same TextKit font, leading, and wrap width. The outer
/// bubble can then hug the longest wrapped line without truncating the last glyph.
private struct ExchangeText: UIViewRepresentable {
  let text: String
  let width: CGFloat
  let color: UIColor
  @Environment(\.displayScale) private var displayScale
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  func makeUIView(context: Context) -> MessageLabel { MessageLabel() }
  func updateUIView(_ label: MessageLabel, context: Context) {
    _ = dynamicTypeSize // Observe the environment before resolving UIKit's matching scale.
    label.update(text: text, color: color)
  }
  func sizeThatFits(_ proposal: ProposedViewSize, uiView label: MessageLabel, context: Context) -> CGSize? {
    label.fit(maxWidth: min(width, proposal.width ?? width), scale: max(1, displayScale))
  }

  final class MessageLabel: UILabel {
    private let storage = NSTextStorage()
    private let manager = NSLayoutManager()
    private let indenter = NSTextContainer(size: .zero)
    private var signature: String?
    private var fontSize: CGFloat = 0
    private var paint: UIColor?

    init() {
      super.init(frame: .zero)
      backgroundColor = .clear
      numberOfLines = 0
      lineBreakMode = .byWordWrapping
      isAccessibilityElement = true
      accessibilityTraits = .staticText
      indenter.lineFragmentPadding = 0
      indenter.lineBreakMode = .byWordWrapping
      storage.addLayoutManager(manager)
      manager.addTextContainer(indenter)
    }
    required init?(coder: NSCoder) { fatalError("Created in code") }
    func update(text: String, color: UIColor) {
      let metrics = UIFontMetrics(forTextStyle: .body)
      let body = BloomTextStyle.step(.body)
      let size = metrics.scaledValue(for: body.size, compatibleWith: traitCollection)
      guard signature != text || fontSize != size || paint != color else { return }
      let font = UIFont(name: body.postScriptName, size: size) ?? UIFont.systemFont(ofSize: size)
      let line = metrics.scaledValue(for: body.lineHeight ?? body.size, compatibleWith: traitCollection)
      let style = NSMutableParagraphStyle()
      style.lineBreakMode = .byWordWrapping
      style.minimumLineHeight = line
      style.maximumLineHeight = line
      let value = NSAttributedString(string: text, attributes: [
        .font: font, .foregroundColor: color, .paragraphStyle: style,
        .baselineOffset: (line - font.lineHeight) / 2,
      ])
      signature = text
      paint = color
      fontSize = size
      attributedText = value
      accessibilityLabel = text
      storage.setAttributedString(value)
    }
    func fit(maxWidth: CGFloat, scale: CGFloat) -> CGSize {
      indenter.size = CGSize(width: max(1, maxWidth), height: .greatestFiniteMagnitude)
      manager.ensureLayout(for: indenter)
      let range = manager.glyphRange(for: indenter)
      var longest: CGFloat = 0
      manager.enumerateLineFragments(forGlyphRange: range) { _, used, _, _, _ in longest = max(longest, used.width) }
      let height = manager.usedRect(for: indenter).height
      return CGSize(width: min(maxWidth, ceil(longest * scale) / scale), height: ceil(height * scale) / scale)
    }
  }
}
#endif
