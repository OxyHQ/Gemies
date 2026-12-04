package expo.modules.gemiesystemcall

import android.os.Build
import android.os.ParcelUuid
import androidx.annotation.RequiresApi
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/** Switch only this Telecom call; keep the exact previous headset when it remains available. */
@RequiresApi(Build.VERSION_CODES.O)
internal class GemieCallRoutes(
  private val call: CallControlScope,
  private val scope: CoroutineScope,
  private val onChanged: () -> Unit,
) {
  private var active: CallEndpointCompat? = null
  private var available: List<CallEndpointCompat> = emptyList()
  private var previous: ParcelUuid? = null
  private var changing = false
  private var initialRoute = true
  private var awaitingReceiver = false
  val audioReady get() = !initialRoute && !awaitingReceiver

  val atEar get() = active?.type == CallEndpointCompat.TYPE_EARPIECE
  val speakerOn get() = active?.type == CallEndpointCompat.TYPE_SPEAKER
  val canSwitch get() = destination() != null

  fun observe() = scope.launch {
    call.currentCallEndpoint.combine(call.availableEndpoints) { endpoint, endpoints ->
      endpoint to endpoints
    }.collect { (endpoint, endpoints) ->
      active = endpoint
      available = endpoints
      if (!speakerOn) previous = endpoint.identifier
      if (initialRoute && endpoints.isNotEmpty() && endpoint.type != CallEndpointCompat.TYPE_UNKNOWN) {
        initialRoute = false
        val receiver = endpoints.firstOrNull { it.type == CallEndpointCompat.TYPE_EARPIECE }
        if (speakerOn && receiver != null) {
          awaitingReceiver = true
          request(receiver)
        }
      }
      if (!speakerOn || endpoints.none { it.type == CallEndpointCompat.TYPE_EARPIECE }) awaitingReceiver = false
      onChanged()
    }
  }

  private fun destination(): CallEndpointCompat? {
    if (active == null) return null
    if (!speakerOn) return available.firstOrNull { it.type == CallEndpointCompat.TYPE_SPEAKER }
    val others = available.filter { it.type != CallEndpointCompat.TYPE_SPEAKER && it.type != CallEndpointCompat.TYPE_UNKNOWN }
    return others.firstOrNull { it.identifier == previous }
      ?: others.firstOrNull { it.type == CallEndpointCompat.TYPE_WIRED_HEADSET }
      ?: others.firstOrNull { it.type == CallEndpointCompat.TYPE_BLUETOOTH }
      ?: others.firstOrNull { it.type == CallEndpointCompat.TYPE_EARPIECE }
      ?: others.firstOrNull()
  }

  fun toggle() = setSpeaker(!speakerOn)

  fun setSpeaker(enabled: Boolean) {
    if (speakerOn != enabled) destination()?.let(::request)
  }

  private fun request(endpoint: CallEndpointCompat) {
    if (changing) return
    changing = true
    scope.launch {
      var accepted = false
      try {
        // The endpoint flow, including changes from a headset or the OS, owns the displayed state.
        accepted = call.requestEndpointChange(endpoint) is CallControlResult.Success
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (_: Exception) {
        // A headset can disappear between selecting its endpoint and Telecom applying it.
      } finally {
        changing = false
        if (awaitingReceiver && !accepted) {
          awaitingReceiver = false
          onChanged()
        }
      }
    }
  }
}
