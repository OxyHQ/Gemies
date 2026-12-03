#if os(iOS)
import UIKit
import SwiftUI
import BloomUI
import ExchangePresentation

/// A single recycled native list. Newest-first storage keeps older pages outside the reader's
/// existing coordinates, including when the newest message is taller than the screen.
struct ExchangeCollection: UIViewControllerRepresentable {
  let snapshot: ExchangeSnapshot
  let selected: Set<String>
  let reader: ExchangeReader
  let palette: BloomPalette
  let scheme: ColorScheme
  func makeUIViewController(context: Context) -> ExchangeController { ExchangeController() }
  func updateUIViewController(_ controller: ExchangeController, context: Context) {
    controller.update(snapshot, selected: selected, reader: reader, palette: palette, scheme: scheme)
  }
}

@MainActor final class ExchangeController: UIViewController, UICollectionViewDelegate {
  private typealias Source = UICollectionViewDiffableDataSource<Int, String>
  private var collection: UICollectionView!
  private var source: Source!
  private var snapshot: ExchangeSnapshot?
  private weak var reader: ExchangeReader?
  private var palette = BloomPalette.unresolved
  private var scheme = ColorScheme.light
  private var selected: Set<String> = []
  private var rows: [String: ExchangeRow] = [:]
  private var width: CGFloat = 0
  private var oldestRequested: String?
  private var lastReported: ExchangePosition?
  private var pendingAnchor: ExchangePosition?
  private var colorSignature: [BloomRGBA] = []
  private var revision = 0

  override func loadView() {
    let item = NSCollectionLayoutItem(layoutSize: .init(widthDimension: .fractionalWidth(1), heightDimension: .estimated(64)))
    let group = NSCollectionLayoutGroup.vertical(layoutSize: item.layoutSize, subitems: [item])
    let section = NSCollectionLayoutSection(group: group)
    section.contentInsets = .init(top: 12, leading: 0, bottom: 16, trailing: 0)
    collection = UICollectionView(frame: .zero, collectionViewLayout: UICollectionViewCompositionalLayout(section: section))
    collection.backgroundColor = .clear
    collection.contentInsetAdjustmentBehavior = .never
    collection.transform = CGAffineTransform(scaleX: 1, y: -1)
    collection.accessibilityIdentifier = "exchange-history"
    collection.delegate = self
    let cell = UICollectionView.CellRegistration<UICollectionViewCell, String> { [weak self] cell, _, id in
      self?.configure(cell, id: id)
    }
    source = Source(collectionView: collection) { view, index, id in
      view.dequeueConfiguredReusableCell(using: cell, for: index, item: id)
    }
    view = collection
  }

  private func configure(_ cell: UICollectionViewCell, id: String) {
    guard let snapshot, let reader, let row = rows[id] else { return }
    cell.backgroundColor = .clear
    let rail = min(max(collection.bounds.width, 1), 768)
    let selecting = !selected.isEmpty
    let checked = selected.contains(id)
    let inner = rail - 32 - (selecting ? 32 : 0)
    let maxBubble = max(25, min(inner * 0.8, inner - (selecting ? 0 : 52)))
    let slot = snapshot.portraits[row.authorId].flatMap { reader.slot($0.key) }
    let palette = self.palette
    let scheme = self.scheme
    cell.contentConfiguration = UIHostingConfiguration {
      ExchangeCell(row: row, maxBubble: maxBubble, selecting: selecting,
        selected: checked, canOpenAuthor: snapshot.canOpenAuthor,
        reducedMotion: snapshot.reducedMotion, labels: snapshot.labels, slot: slot, reader: reader)
        .frame(width: rail)
        .frame(maxWidth: .infinity)
        // UIKit may replace its content view when assigning a hosting configuration.
        // Counter the inverted collection on the hosted row itself, including its controls.
        .scaleEffect(x: 1, y: -1)
        .environment(\.bloomPalette, palette)
        .environment(\.colorScheme, scheme)
    }.margins(.all, 0)
  }

  func update(_ next: ExchangeSnapshot, selected: Set<String>, reader: ExchangeReader, palette: BloomPalette, scheme: ColorScheme) {
    loadViewIfNeeded()
    let old = snapshot
    let colors = [Tokens.Color.foreground, .onPrimary, .primary, .muted, .popover, .surface].map { palette.rgba($0) }
    let previousSelection = self.selected
    let presentationChanged = colors != colorSignature || self.scheme != scheme || previousSelection.isEmpty != selected.isEmpty ||
      old?.labels != next.labels || old?.canOpenAuthor != next.canOpenAuthor || old?.reducedMotion != next.reducedMotion
    self.selected = selected
    self.palette = palette
    self.scheme = scheme
    self.reader = reader
    colorSignature = colors
    if old === next {
      // Selection and theme updates do not build or diff the full transcript.
      for index in collection.indexPathsForVisibleItems {
        guard let id = source.itemIdentifier(for: index), let cell = collection.cellForItem(at: index),
              presentationChanged || previousSelection.contains(id) != selected.contains(id) else { continue }
        configure(cell, id: id)
      }
      return
    }
    let position = readingPosition()
    let oldRows = rows
    rows = Dictionary(next.rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    snapshot = next
    let ids = next.rows.reversed().map(\.id)
    // The selection model checked this before transport. Guard duplicate IDs on old clients too.
    guard rows.count == ids.count else { reader.send("unsupported", id: ""); return }
    let previousOrder = source.snapshot().itemIdentifiers
    let differentIDs = ids != previousOrder
    let changed = collection.indexPathsForVisibleItems.compactMap { index -> String? in
      guard let id = source.itemIdentifier(for: index), let row = rows[id] else { return nil }
      let oldPortrait = old?.portraits[row.authorId]?.key
      return presentationChanged || previousSelection.contains(id) != selected.contains(id) || oldRows[id] != row || oldPortrait != next.portraits[row.authorId]?.key ? id : nil
    }
    guard differentIDs || !changed.isEmpty else { requestOlderIfNeeded(); return }
    revision += 1
    let change = revision
    var state = NSDiffableDataSourceSnapshot<Int, String>()
    state.appendSections([0])
    state.appendItems(ids)
    state.reconfigureItems(changed)
    if old == nil {
      pendingAnchor = next.initialPosition
    } else if differentIDs, ids.first != previousOrder.first, let position {
      let follows = position.atEnd && selected.isEmpty && !collection.isTracking && !collection.isDecelerating
      pendingAnchor = ExchangePosition(id: follows ? ids.first ?? position.id : position.id,
                                      offset: follows ? 0 : position.offset, atEnd: follows)
    }
    source.apply(state, animatingDifferences: false) { [weak self] in
      guard let self, change == revision else { return }
      restorePendingAnchor()
      reportPosition()
      requestOlderIfNeeded()
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    guard collection.bounds.width > 0 else { return }
    if width != collection.bounds.width {
      width = collection.bounds.width
      var state = source.snapshot()
      let visible = collection.indexPathsForVisibleItems.compactMap { source.itemIdentifier(for: $0) }
      if !visible.isEmpty {
        state.reconfigureItems(visible)
        source.apply(state, animatingDifferences: false)
      }
    }
    restorePendingAnchor()
  }

  private func readingPosition() -> ExchangePosition? {
    guard let index = collection.indexPathsForVisibleItems.min(), let id = source.itemIdentifier(for: index),
          let frame = collection.layoutAttributesForItem(at: index)?.frame else { return nil }
    return ExchangePosition(id: id, offset: Double(collection.contentOffset.y - frame.minY),
                            atEnd: collection.contentOffset.y <= 1)
  }

  private func restorePendingAnchor() {
    guard let anchor = pendingAnchor, collection.bounds.height > 0 else { return }
    if anchor.atEnd {
      pendingAnchor = nil
      collection.setContentOffset(.zero, animated: false)
    } else if let index = source.indexPath(for: anchor.id),
              let attributes = collection.layoutAttributesForItem(at: index) {
      pendingAnchor = nil
      let limit = max(0, collection.contentSize.height - collection.bounds.height)
      collection.setContentOffset(CGPoint(x: 0, y: max(0, min(limit, attributes.frame.minY + anchor.offset))), animated: false)
    }
  }

  private func reportPosition() {
    guard !collection.isTracking, !collection.isDecelerating, let value = readingPosition(), value != lastReported else { return }
    lastReported = value
    reader?.position(value)
  }

  // During a restore or first layout UIKit can display a cell after the diff completion
  // and without a further scroll callback. Its index is authoritative at willDisplay time.
  func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
    requestOlderIfNeeded(visibleIndex: indexPath.item)
  }

  private func requestOlderIfNeeded(visibleIndex: Int? = nil) {
    guard let snapshot, let cursor = snapshot.oldestPageKey, cursor != oldestRequested else { return }
    let firstPage = max(0, snapshot.rows.count - 4)
    let oldestVisible = visibleIndex ?? collection.indexPathsForVisibleItems.map(\.item).max() ?? -1
    guard oldestVisible >= firstPage else { return }
    oldestRequested = cursor
    reader?.send("older", id: cursor)
  }
  func scrollViewDidScroll(_ scrollView: UIScrollView) { requestOlderIfNeeded() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { reportPosition() }
  }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { reportPosition() }
}
#endif
