/// UIKit forwards these touches to the enclosing Fabric message responder as well as SwiftUI.
/// The message owns the menu. Its SwiftUI control consumes the hold to suppress its tap.
enum GemieMessageGesture {
  static func enclosingHold(_ enabled: Bool) -> (() -> Void)? {
    enabled ? {} : nil
  }
}
