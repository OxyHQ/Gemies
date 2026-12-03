package expo.modules.gemiesystemcall

import android.os.Build
import android.os.ParcelUuid
import androidx.annotation.RequiresApi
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

  val speakerOn get() = active?.type == CallEndpointCompat.TYPE_SPEAKER
  val canSwitch get() = destination() != null

  fun observe() = scope.launch {
    call.currentCallEndpoint.combine(call.availableEndpoints) { endpoint, endpoints ->
      endpoint to endpoints
    }.collect { (endpoint, endpoints) ->
      active = endpoint
      available = endpoints
      if (!speakerOn) previous = endpoint.identifier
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

  fun toggle() {
    if (changing) return
    val endpoint = destination() ?: return
    changing = true
    scope.launch {
      try {
        // The endpoint flow, including changes from a headset or the OS, owns the displayed state.
        call.requestEndpointChange(endpoint)
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (_: Exception) {
        // A headset can disappear between selecting its endpoint and Telecom applying it.
      } finally {
        changing = false
      }
    }
  }
}
