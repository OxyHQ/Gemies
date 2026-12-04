import AVFAudio
import CallKit
import Foundation
import UIKit

typealias SystemCallCompletion = (Result<Void, Error>) -> Void

private struct SystemCallError: LocalizedError {
  let reason: String
  var errorDescription: String? { reason }
}

/// The app's outgoing Gemie calls. CallKit and all methods below run on the main queue.
final class GemieCallProvider: NSObject, CXProviderDelegate {
  private final class Call {
    let id: UUID
    let name: String
    var completeStart: SystemCallCompletion?
    var started = false
    var ending = false
    var answered = false
    var appMuteActions: Set<UUID> = []
    var ringback: AVAudioPlayer?
    var timeout: DispatchWorkItem?

    init(id: UUID, name: String, start: @escaping SystemCallCompletion) {
      self.id = id
      self.name = name
      self.completeStart = start
    }

    func rejectStart(_ reason: String) {
      completeStart?(.failure(SystemCallError(reason: reason)))
      completeStart = nil
    }
  }

  private let controller = CXCallController(queue: .main)
  private var provider: CXProvider?
  private var providerReady = false
  private var current: Call?
  private var audioOwner: UUID?
  // A fast redial can arrive before CallKit performs the preceding end transaction.
  private var next: Call?
  var onEnd: ((UUID) -> Void)?
  var onMute: ((UUID, Bool) -> Void)?
  var onAudioRoute: ((UUID, Bool, Bool) -> Void)?
  private var routeObserver: NSObjectProtocol?
  private var ownsProximity = false

  private func updateRoute() {
    guard let call = current, audioOwner == call.id, !call.ending else { return }
    let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
    let receiver = outputs.contains { $0.portType == .builtInReceiver }
    let speaker = outputs.contains { $0.portType == .builtInSpeaker }
    let device = UIDevice.current
    if receiver && !device.isProximityMonitoringEnabled {
      device.isProximityMonitoringEnabled = true
      ownsProximity = device.isProximityMonitoringEnabled
    } else if !receiver && ownsProximity {
      device.isProximityMonitoringEnabled = false
      ownsProximity = false
    }
    onAudioRoute?(call.id, speaker, !outputs.isEmpty && (!speaker || device.userInterfaceIdiom == .phone || AVAudioSession.sharedInstance().availableInputs?.contains { $0.portType != .builtInMic } == true))
  }

  private func stopObservingRoute() {
    if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }
    routeObserver = nil
    if ownsProximity { UIDevice.current.isProximityMonitoringEnabled = false }
    ownsProximity = false
  }

  func setSpeaker(id: String, enabled: Bool) throws {
    guard let call = current, call.id == UUID(uuidString: id), audioOwner == call.id, !call.ending else { return }
    try AVAudioSession.sharedInstance().overrideOutputAudioPort(enabled ? .speaker : .none)
    updateRoute()
  }

  func start(id: String, name: String, completion: @escaping SystemCallCompletion) {
    guard let uuid = UUID(uuidString: id) else {
      completion(.failure(SystemCallError(reason: "Invalid call ID")))
      return
    }
    let call = Call(id: uuid, name: name, start: completion)
    if let current {
      guard current.ending, next == nil else {
        call.rejectStart("Another call is active")
        return
      }
      next = call
    } else {
      begin(call)
    }
  }

  private func begin(_ call: Call) {
    if provider == nil {
      let configuration = CXProviderConfiguration()
      configuration.supportedHandleTypes = [.generic]
      configuration.maximumCallGroups = 1
      configuration.maximumCallsPerCallGroup = 1
      let newProvider = CXProvider(configuration: configuration)
      newProvider.setDelegate(self, queue: .main)
      provider = newProvider
    }
    current = call
    let timeout = DispatchWorkItem { [weak self, weak call] in
      guard let self, let call, self.current === call else { return }
      self.provider?.reportCall(with: call.id, endedAt: Date(), reason: .failed)
      self.finish(call, reason: "The system could not activate call audio")
    }
    call.timeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: timeout)
    if providerReady { requestStart(call) }
  }

  func providerDidBegin(_ provider: CXProvider) {
    guard self.provider === provider else { return }
    providerReady = true
    if let call = current { requestStart(call) }
  }

  private func requestStart(_ call: Call) {
    guard !call.ending else {
      finish(call, reason: "Call cancelled")
      return
    }
    let action = CXStartCallAction(
      call: call.id, handle: CXHandle(type: .generic, value: call.name))
    action.isVideo = false
    controller.request(CXTransaction(action: action)) { [weak self] error in
      if let error { self?.finish(call, reason: error.localizedDescription) }
    }
  }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    guard let call = current, call.id == action.callUUID else {
      action.fail()
      return
    }
    guard !call.ending else {
      action.fail()
      finish(call, reason: "Call cancelled")
      return
    }
    do {
      // CallKit activates the session. The JS media engine starts after didActivate.
      try AVAudioSession.sharedInstance().setCategory(
        .playAndRecord, mode: .voiceChat,
        options: [.allowBluetooth])
    } catch {
      action.fail()
      finish(call, reason: error.localizedDescription)
      return
    }
    let update = CXCallUpdate()
    update.localizedCallerName = call.name
    update.supportsDTMF = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    provider.reportCall(with: call.id, updated: update)
    call.started = true
    provider.reportOutgoingCall(with: call.id, startedConnectingAt: Date())
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    guard let call = current, call.started, !call.ending else { return }
    audioOwner = call.id
    stopObservingRoute()
    routeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: audioSession, queue: .main
    ) { [weak self] _ in self?.updateRoute() }
    updateRoute()
    call.timeout?.cancel()
    call.completeStart?(.success(()))
    call.completeStart = nil
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    let interrupted = audioOwner
    audioOwner = nil
    // This provider offers no hold. If the system takes audio during an ongoing call,
    // end its network session and capture rather than leaving a silent connected call.
    guard let call = current, call.id == interrupted, !call.ending else { return }
    provider.reportCall(with: call.id, endedAt: Date(), reason: .failed)
    finish(call, reason: "Call audio interrupted")
  }

  /// The cue shares CallKit’s audio session. Releasing it never deactivates the microphone.
  func playRingback(id: String, uri: String) throws {
    guard let call = current, call.id == UUID(uuidString: id), call.id == audioOwner,
      !call.ending, !call.answered, call.ringback == nil
    else { return }
    let url = uri.hasPrefix("/") ? URL(fileURLWithPath: uri) : URL(string: uri)
    guard let url, url.isFileURL else { throw SystemCallError(reason: "Expected local call audio") }
    let player = try AVAudioPlayer(contentsOf: url)
    player.numberOfLoops = -1
    guard player.play() else { throw SystemCallError(reason: "Could not play call audio") }
    call.ringback = player
  }

  func answer(id: String) {
    guard let call = current, call.id == UUID(uuidString: id), call.started,
      !call.ending, !call.answered
    else { return }
    call.answered = true
    call.ringback?.stop()
    call.ringback = nil
    provider?.reportOutgoingCall(with: call.id, connectedAt: Date())
  }

  func setMuted(id: String, muted: Bool, completion: @escaping SystemCallCompletion) {
    guard let call = current, call.id == UUID(uuidString: id), !call.ending else {
      completion(.success(()))
      return
    }
    let action = CXSetMutedCallAction(call: call.id, muted: muted)
    call.appMuteActions.insert(action.uuid)
    controller.request(CXTransaction(action: action)) { error in
      if let error {
        call.appMuteActions.remove(action.uuid)
        completion(.failure(error))
      } else {
        completion(.success(()))
      }
    }
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    guard let call = current, call.id == action.callUUID, !call.ending else {
      action.fail()
      return
    }
    // The app already applied its own action. Echoing it can undo a later tap while
    // two transactions are in flight. Actions initiated in the system UI reach JS.
    if call.appMuteActions.remove(action.uuid) == nil { onMute?(call.id, action.isMuted) }
    action.fulfill()
  }

  func end(id: String) {
    let uuid = UUID(uuidString: id)
    if let next, next.id == uuid {
      next.rejectStart("Call cancelled")
      self.next = nil
      return
    }
    guard let call = current, call.id == uuid, !call.ending else { return }
    call.ending = true
    stopObservingRoute()
    call.ringback?.stop()
    call.ringback = nil
    call.rejectStart("Call cancelled")
    // A pending start action will fail in its delegate instead of opening a cancelled call.
    guard call.started else { return }
    controller.request(CXTransaction(action: CXEndCallAction(call: call.id))) { [weak self] error in
      guard let self, self.current === call, let error else { return }
      self.provider?.reportCall(with: call.id, endedAt: Date(), reason: .failed)
      self.finish(call, reason: error.localizedDescription)
    }
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    guard let call = current, call.id == action.callUUID else {
      action.fail()
      return
    }
    action.fulfill()
    finish(call, reason: "Call ended", endedBySystem: true)
  }

  func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
    guard let action = action as? CXCallAction, let call = current,
      call.id == action.callUUID
    else { return }
    provider.reportCall(with: call.id, endedAt: Date(), reason: .failed)
    finish(call, reason: "System call action timed out")
  }

  func providerDidReset(_ provider: CXProvider) {
    guard self.provider === provider else { return }
    self.provider = nil
    providerReady = false
    audioOwner = nil
    next?.rejectStart("Call service reset")
    next = nil
    if let call = current { finish(call, reason: "Call service reset") }
  }

  private func finish(_ call: Call, reason: String, endedBySystem: Bool = false) {
    guard current === call else { return }
    stopObservingRoute()
    current = nil
    let wasReady = call.completeStart == nil
    call.ringback?.stop()
    call.ringback = nil
    call.timeout?.cancel()
    call.rejectStart(reason)
    if !call.ending && (wasReady || endedBySystem) { onEnd?(call.id) }
    if let next {
      self.next = nil
      begin(next)
    }
  }

  func invalidate() {
    if let provider {
      providerDidReset(provider)
      provider.invalidate()
      self.provider = nil
    }
  }
}
