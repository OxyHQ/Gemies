import ExpoModulesCore

public final class GemieSystemCallModule: Module {
  private let calls = GemieCallProvider()

  private func completion(for promise: Promise) -> SystemCallCompletion {
    { result in
      switch result {
      case .success: promise.resolve()
      case .failure(let error): promise.reject("ERR_GEMIE_CALL", error.localizedDescription)
      }
    }
  }

  public func definition() -> ModuleDefinition {
    Name("GemieSystemCall")
    Events("onEndCall", "onMuteCall", "onAudioRoute")
    OnCreate { [weak self] in
      self?.calls.onEnd = { [weak self] id in
        self?.sendEvent("onEndCall", ["id": id.uuidString.lowercased()])
      }
      self?.calls.onAudioRoute = { [weak self] id, speaker, canSwitch in
        self?.sendEvent("onAudioRoute", ["id": id.uuidString.lowercased(), "speaker": speaker, "canSwitch": canSwitch])
      }
      self?.calls.onMute = { [weak self] id, muted in
        self?.sendEvent("onMuteCall", ["id": id.uuidString.lowercased(), "muted": muted])
      }
    }
    OnDestroy { [calls] in DispatchQueue.main.async { calls.invalidate() } }
    AsyncFunction("startCall") { (id: String, name: String, promise: Promise) in
      self.calls.start(id: id, name: name, completion: self.completion(for: promise))
    }.runOnQueue(.main)
    AsyncFunction("playRingback") { (id: String, uri: String) in
      try self.calls.playRingback(id: id, uri: uri)
    }.runOnQueue(.main)
    AsyncFunction("answerCall") { (id: String) in self.calls.answer(id: id) }.runOnQueue(.main)
    AsyncFunction("setSpeaker") { (id: String, enabled: Bool) in
      try self.calls.setSpeaker(id: id, enabled: enabled)
    }.runOnQueue(.main)
    AsyncFunction("endCall") { (id: String) in self.calls.end(id: id) }.runOnQueue(.main)
    AsyncFunction("setMuted") { (id: String, muted: Bool, promise: Promise) in
      self.calls.setMuted(id: id, muted: muted, completion: self.completion(for: promise))
    }.runOnQueue(.main)
  }
}
