package expo.modules.gemiedeviceactions

import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class GemieDeviceActionsModule : Module() {
  private val numberPattern = Regex("""\+?[0-9]{3,15}""")
  private fun dialer(number: String) = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))
  private fun composer(number: String) = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", number, null))

  override fun definition() = ModuleDefinition {
    Name("GemieDeviceActions")
    Function("available") { capability: String ->
      val manager = appContext.reactContext?.packageManager ?: return@Function false
      when (capability) {
        "calls" -> dialer("").resolveActivity(manager) != null
        "messages" -> composer("").resolveActivity(manager) != null
        else -> false
      }
    }
    AsyncFunction("openDialer") { number: String ->
      require(numberPattern.matches(number))
      appContext.throwingActivity.startActivity(dialer(number))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openMessageComposer") { number: String, text: String ->
      require(numberPattern.matches(number) && text.length <= 2000)
      appContext.throwingActivity.startActivity(composer(number).putExtra("sms_body", text))
    }.runOnQueue(Queues.MAIN)
  }
}
