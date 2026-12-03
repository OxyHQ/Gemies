import SwiftUI
import BloomUI
import GemieCallBody

@main struct CallCheck: App {
  init() { GemieCallBody__register() }
  var body: some Scene { WindowGroup { Session() } }
}

private struct Session: View {
  @State private var answered = false
  @State private var muted = false
  @State private var outputMuted = false
  @State private var ended = false

  var body: some View {
    SwiftUI.VStack {
      if ended {
        SwiftUI.Text("Call ended")
      } else {
        SwiftUI.Button("Connect") { answered = true }
        MountedCall(answered: answered, muted: muted, outputMuted: outputMuted) { event in
          switch event {
          case "onMute": muted.toggle()
          case "onOutput": outputMuted.toggle()
          case "onEnd": ended = true
          default: break
          }
        }
      }
    }
  }
}

/// Exercise the SwiftUI host used by the production Fabric component and its per-view events.
private struct MountedCall: UIViewControllerRepresentable {
  let answered: Bool
  let muted: Bool
  let outputMuted: Bool
  let onEvent: (String) -> Void

  func makeUIViewController(context: Context) -> BloomIslandController { BloomIslandController() }

  func updateUIViewController(_ controller: BloomIslandController, context: Context) {
    let state: [String: Any] = [
      "answered": answered, "reconnecting": false, "duration": "00:03", "callingLabel": "Calling…",
      "reconnectingLabel": "Reconnecting…", "notice": "", "short": false, "muted": muted,
      "outputMuted": outputMuted, "audioCaption": "Audio", "audioLabel": outputMuted ? "Enable audio" : "Disable audio",
      "endLabel": "End call", "muteCaption": "Mute", "muteLabel": muted ? "Unmute microphone" : "Mute microphone",
    ]
    let json = try! JSONSerialization.data(withJSONObject: state, options: .sortedKeys)
    controller.onEvent = { name, _ in onEvent(name) }
    controller.update(name: "GemieCallBody", key: "", props: String(decoding: json, as: UTF8.self),
                      preset: "", scheme: "dark", colors: "{}")
  }
}
