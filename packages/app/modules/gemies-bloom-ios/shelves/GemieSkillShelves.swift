import CoreGraphics
import Foundation
import SwiftUI
import BloomUI
import SkillCatalogue

private struct Book: Decodable, Identifiable {
  let id, title, author, date, texture, actionLabel: String
  let installed: Bool
}

private struct Section: Decodable, Identifiable {
  let key, title: String
  let books: [Book]
  let paginated: Bool
  var id: String { key }
}

private struct ShelvesData: Decodable {
  let sections: [Section]
  let dark: Bool
}

@MainActor @objc(GemieSkillShelves)
public final class GemieSkillShelves: NSObject {
  @objc public static func registerView() {
    BloomIslands.register("GemieSkillShelves") { json, emit in
      guard let props = try? JSONDecoder().decode(ShelvesData.self, from: Data(json.utf8)) else { return nil }
      return AnyView(SwiftUI.VStack(alignment: .leading, spacing: 20) {
        ForEach(props.sections) { section in
          Books(section: section, dark: props.dark) { action, id in
            guard let value = try? JSONEncoder().encode(id) else { return }
            emit(action, String(decoding: value, as: UTF8.self))
          }
        }
      }.frame(maxWidth: .infinity))
    }
  }
}

private struct Books: View {
  let section: Section
  let dark: Bool
  let event: (String, String) -> Void
  @State private var requestedTail: String?

  var body: some View {
    SkillShelf(title: section.title) {
      GeometryReader { geometry in
        let threshold = geometry.size.width * 1.5
        SwiftUI.ScrollView(.horizontal, showsIndicators: false) {
          LazyHStack(alignment: .top, spacing: 10) {
            ForEach(section.books) { book in
              SkillBook(width: 110, installed: book.installed, actionLabel: book.actionLabel, onInstall: {
                if !book.installed { event("install", book.id) }
              }) {
                Cover(book: book, dark: dark) { event("open", book.id) }
              }
            }
          }
          .padding(.horizontal, 16)
          .background(alignment: .trailing) {
            if section.paginated, let tail = section.books.last?.id {
              Color.clear.frame(width: 1)
                .onGeometryChange(for: Bool.self) { proxy in
                  proxy.frame(in: .named(section.id)).minX <= threshold
                } action: { near in
                  guard near, requestedTail != tail else { return }
                  requestedTail = tail
                  event("more", "")
                }
                .id(tail)
            }
          }
        }.coordinateSpace(name: section.id)
          .accessibilityIdentifier("compiled-shelf-\(section.key)")
      }.frame(height: 199)
    }
  }
}

/// The same 6 × 9 frame-zero texture supplied to Android. Only visible books decode one tiny image.
private struct Texture: View, Equatable {
  let packed: String
  static func image(_ packed: String) -> CGImage? {
    let ascii = Array(packed.utf8)
    guard ascii.count == 6 * 9 * 6 else { return nil }
    func nibble(_ byte: UInt8) -> UInt8? {
      switch byte {
      case 48...57: byte - 48
      case 65...70: byte - 55
      case 97...102: byte - 87
      default: nil
      }
    }
    var rgb = [UInt8]()
    rgb.reserveCapacity(6 * 9 * 3)
    for i in stride(from: 0, to: ascii.count, by: 2) {
      guard let upper = nibble(ascii[i]), let lower = nibble(ascii[i + 1]) else { return nil }
      rgb.append(upper << 4 | lower)
    }
    guard let source = CGDataProvider(data: Data(rgb) as CFData) else { return nil }
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let grid = CGImage(width: 6, height: 9, bitsPerComponent: 8, bitsPerPixel: 24, bytesPerRow: 18,
            space: space, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: source, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
          let bitmap = CGContext(data: nil, width: 110, height: 165, bitsPerComponent: 8, bytesPerRow: 0,
            space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    // SwiftUI's native image pipeline can smooth a 6 × 9 texture before applying its
    // interpolation preference. Expand on Core Graphics once per visible cover.
    bitmap.interpolationQuality = .none
    bitmap.draw(grid, in: CGRect(x: 0, y: 0, width: 110, height: 165))
    return bitmap.makeImage()
  }

  var body: some View {
    if let bitmap = Self.image(packed) {
      Image(decorative: bitmap, scale: 1).interpolation(.none).resizable()
    }
  }
}

private struct Cover: View {
  let book: Book
  let dark: Bool
  let open: () -> Void
  @ScaledMetric(relativeTo: .body) private var titleSize: CGFloat = 19
  @ScaledMetric(relativeTo: .body) private var metaSize: CGFloat = 9

  var body: some View {
    let paper = dark ? Color.black : .white
    let ink = dark ? Color.white : .black
    SwiftUI.Button(action: open) {
      Texture(packed: book.texture).equatable()
        .frame(width: 110, height: 165)
        .overlay(alignment: .bottom) {
          SwiftUI.VStack(alignment: .leading, spacing: 0) {
            SwiftUI.Text(verbatim: book.title).font(.system(size: titleSize, weight: .black))
              .lineLimit(3).foregroundStyle(ink.opacity(dark ? 0.95 : 0.9))
            SwiftUI.Spacer(minLength: 0)
            if !book.author.isEmpty {
              SwiftUI.Text(verbatim: book.author).font(.system(size: metaSize))
                .lineLimit(1).foregroundStyle(ink.opacity(dark ? 0.6 : 0.5))
            }
            if !book.date.isEmpty {
              SwiftUI.Text(verbatim: book.date).font(.system(size: metaSize))
                .lineLimit(1).foregroundStyle(ink.opacity(dark ? 0.4 : 0.35))
            }
          }.padding(7.7).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(LinearGradient(stops: [.init(color: paper.opacity(0), location: 0),
              .init(color: paper.opacity(0.55), location: 0.35), .init(color: paper.opacity(0.85), location: 1)],
              startPoint: .top, endPoint: .bottom))
            .frame(height: 108).padding(2)
        }
        .clipShape(RoundedRectangle(cornerRadius: 4))
    }.buttonStyle(.plain).accessibilityLabel(book.title)
  }
}
