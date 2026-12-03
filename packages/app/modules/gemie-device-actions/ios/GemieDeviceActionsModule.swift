import ExpoModulesCore
import MessageUI

private final class ComposerDelegate: NSObject, MFMessageComposeViewControllerDelegate {
  func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
    controller.dismiss(animated: true)
  }
}

public final class GemieDeviceActionsModule: Module {
  private let delegate = ComposerDelegate()

  private func valid(_ number: String) -> Bool {
    number.range(of: #"^\+?[0-9]{3,15}$"#, options: .regularExpression) != nil
  }

  public func definition() -> ModuleDefinition {
    Name("GemieDeviceActions")
    AsyncFunction("available") { (capability: String) -> Bool in
      switch capability {
      case "calls":
        guard let url = URL(string: "tel:") else { return false }
        return UIApplication.shared.canOpenURL(url)
      case "messages": return MFMessageComposeViewController.canSendText()
      default: return false
      }
    }.runOnQueue(.main)
    AsyncFunction("openDialer") { (number: String, promise: Promise) in
      guard self.valid(number), let url = URL(string: "tel:" + number) else {
        promise.reject("ERR_DEVICE_INPUT", "Invalid phone number")
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in
        if opened { promise.resolve() }
        else { promise.reject("ERR_DEVICE_UNAVAILABLE", "Phone is unavailable") }
      }
    }.runOnQueue(.main)
    AsyncFunction("openMessageComposer") { (number: String, text: String, promise: Promise) in
      guard self.valid(number), text.utf16.count <= 2000,
            MFMessageComposeViewController.canSendText(),
            let parent = self.appContext?.utilities?.currentViewController(),
            !(parent is MFMessageComposeViewController), !parent.isBeingDismissed else {
        promise.reject("ERR_DEVICE_UNAVAILABLE", "Message composer is unavailable")
        return
      }
      let composer = MFMessageComposeViewController()
      composer.recipients = [number]
      composer.body = text
      composer.messageComposeDelegate = self.delegate
      parent.present(composer, animated: true) { promise.resolve() }
    }.runOnQueue(.main)
  }
}
