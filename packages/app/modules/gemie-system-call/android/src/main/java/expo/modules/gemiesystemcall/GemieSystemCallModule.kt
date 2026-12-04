package expo.modules.gemiesystemcall

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class GemieSystemCallModule : Module() {
  private var ownedCall: GemieCall? = null

  override fun definition() = ModuleDefinition {
    Name("GemieSystemCall")
    Events("onEndCall", "onMuteCall", "onAudioRoute")

    AsyncFunction("startCall") { id: String, name: String, promise: Promise ->
      val context = requireNotNull(appContext.reactContext).applicationContext
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !GemieCall.supported(context)) {
        promise.reject("ERR_CALL_UNAVAILABLE", "System calls are unavailable on this device", null)
      } else {
        val call = GemieCall.start(context, id, name, askForMicrophone = { granted ->
          requireNotNull(appContext.permissions).askForPermissions({
            Handler(Looper.getMainLooper()).post {
              granted(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
            }
          }, Manifest.permission.RECORD_AUDIO)
        }) { event, payload -> sendEvent(event, payload) }
        ownedCall = call
        call.admitted.invokeOnCompletion { failure ->
          if (failure == null) promise.resolve()
          else promise.reject(if (failure is SecurityException) "ERR_CALL_PERMISSION" else "ERR_CALL_UNAVAILABLE",
            failure.localizedMessage ?: "Telecom could not start the call", failure)
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("playRingback") { id: String, uri: String ->
      ownedCall?.takeIf { it.id == id }?.playRingback(uri)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("answerCall") { id: String ->
      ownedCall?.takeIf { it.id == id }?.answered()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setMuted") { id: String, muted: Boolean ->
      ownedCall?.takeIf { it.id == id }?.setLocalMute(muted)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setSpeaker") { id: String, enabled: Boolean ->
      ownedCall?.takeIf { it.id == id }?.setSpeaker(enabled)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("endCall") { id: String ->
      ownedCall?.takeIf { it.id == id }?.finish()
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      Handler(Looper.getMainLooper()).post { ownedCall?.finish() }
    }
  }
}
