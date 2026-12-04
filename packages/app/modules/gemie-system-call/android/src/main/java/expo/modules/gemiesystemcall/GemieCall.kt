package expo.modules.gemiesystemcall

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.PowerManager
import android.os.Build
import android.telecom.DisconnectCause
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** One outgoing app call. Telecom owns audio routing; the SDK owns media and connection readiness. */
internal class GemieCall private constructor(
  private val context: Context,
  val id: String,
  val name: String,
  private val emit: (String, Map<String, Any>) -> Unit,
) {
  companion object {
    var current: GemieCall? = null
      private set

    // An immediate redial must wait for Telecom to release the previous call.
    private val telecomSlot = Mutex()

    fun supported(context: Context) =
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELECOM)

    @RequiresApi(Build.VERSION_CODES.O)
    fun start(
      context: Context,
      id: String,
      name: String,
      askForMicrophone: ((Boolean) -> Unit) -> Unit,
      emit: (String, Map<String, Any>) -> Unit,
    ): GemieCall {
      current?.let {
        check(it.id == id) { "Another call is already in progress" }
        return it
      }
      val call = GemieCall(context, id, name, emit)
      current = call
      try {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
          call.begin(true)
        } else {
          askForMicrophone(call::begin)
        }
      } catch (error: Exception) {
        call.finish(cause = error)
      }
      return call
    }
  }

  val admitted = CompletableDeferred<Unit>()
  private var submitted = false
  private var inForeground = false
  private val job = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var control: CallControlScope? = null
  private var routes: GemieCallRoutes? = null
  val speakerOn get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && routes?.speakerOn == true
  val canSwitchSpeaker get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && routes?.canSwitch == true
  private val proximity by lazy {
    val power = context.getSystemService(PowerManager::class.java)
    if (power?.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) == true)
      power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Gemies:earpiece").apply { setReferenceCounted(false) }
    else null
  }
  private var ended = false
  private var ringback: MediaPlayer? = null
  private var activationRequested = false
  var service: GemieCallService? = null
  var connectedAt: Long = 0
    private set
  var muted = false
    private set

  @RequiresApi(Build.VERSION_CODES.O)
  private fun begin(hasMicrophone: Boolean) {
    if (ended || submitted) return
    if (!hasMicrophone) {
      finish(cause = SecurityException("Microphone permission denied"))
      return
    }
    try {
      ContextCompat.startForegroundService(context, GemieCallService.startIntent(context, id, name))
      submitted = true
      addToTelecom()
    } catch (error: Exception) {
      finish(cause = error)
    }
  }

  fun foregroundReady() {
    inForeground = true
    completeAdmissionIfReady()
  }

  private fun completeAdmissionIfReady() {
    if (!ended && inForeground && routes?.audioReady == true) admitted.complete(Unit)
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun addToTelecom() {
    job.launch {
      var muteUpdates: Job? = null
      try {
        telecomSlot.withLock {
          if (ended) return@withLock
          val manager = CallsManager(context)
          manager.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
          // Supplying the receiver before admission prevents a burst of ringback on speaker.
          // Telecom retains its normal selection when a personal accessory is connected.
          val endpoints = withTimeoutOrNull(1000) {
            manager.getAvailableStartingCallEndpoints().first { it.isNotEmpty() }
          }.orEmpty()
          val receiver = endpoints.firstOrNull { it.type == CallEndpointCompat.TYPE_EARPIECE }
          val hasHeadset = endpoints.any { it.type == CallEndpointCompat.TYPE_WIRED_HEADSET || it.type == CallEndpointCompat.TYPE_BLUETOOTH }
          if (ended) return@withLock
          manager.addCall(
            CallAttributesCompat(
              displayName = name,
              address = Uri.fromParts("gemie", id, null),
              direction = CallAttributesCompat.DIRECTION_OUTGOING,
              callCapabilities = 0,
              preferredStartingCallEndpoint = receiver.takeUnless { hasHeadset },
            ),
            onAnswer = { throw IllegalStateException("This is an outgoing call") },
            onDisconnect = { withContext(Dispatchers.Main.immediate) { finish(external = true, platformEnded = true) } },
            onSetActive = { check(connectedAt != 0L) { "Gemie is still connecting" } },
            onSetInactive = { throw IllegalStateException("Hold is not supported") },
          ) {
            val callScope = this
            control = callScope
            if (ended) {
              job.launch { callScope.disconnect(DisconnectCause(DisconnectCause.LOCAL)) }
            } else {
              routes = GemieCallRoutes(callScope, job, ::routeChanged)
              routes?.observe()
              completeAdmissionIfReady()
              activateIfReady()
              muteUpdates = job.launch {
                var systemMuted = false
                callScope.isMuted.collect { next ->
                  if (!ended && next != systemMuted) {
                    systemMuted = next
                    applySystemMute(next)
                  }
                }
              }
            }
          }
        }
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (error: Exception) {
        finish(external = true, platformEnded = true, cause = error)
      } finally {
        muteUpdates?.cancel()
        control = null
        routes = null
        finish(external = true, platformEnded = true)
        job.cancel()
      }
    }
  }

  /** The Pixel tone follows the communication route selected by Telecom, including headsets. */
  fun playRingback(uri: String) {
    if (ended || connectedAt != 0L || ringback != null) return
    val player = MediaPlayer()
    ringback = player
    try {
      player.setAudioAttributes(AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build())
      val source = Uri.parse(uri)
      when (source.scheme) {
        "android.resource", "content", "file" -> player.setDataSource(context, source)
        "asset" -> context.assets.openFd(requireNotNull(source.path).trimStart('/')).use {
          player.setDataSource(it.fileDescriptor, it.startOffset, it.length)
        }
        null -> {
          val id = context.resources.getIdentifier(uri.substringBeforeLast('.'), "raw", context.packageName)
          require(id != 0) { "Missing bundled ringback sound" }
          context.resources.openRawResourceFd(id).use {
            player.setDataSource(it.fileDescriptor, it.startOffset, it.length)
          }
        }
        else -> throw IllegalArgumentException("Ringback must be a local audio asset")
      }
      player.isLooping = true
      player.setOnPreparedListener {
        if (ringback === it && !ended && connectedAt == 0L) it.start()
      }
      player.setOnErrorListener { failed, _, _ ->
        if (ringback === failed) stopRingback()
        true
      }
      player.prepareAsync()
    } catch (error: Exception) {
      stopRingback()
      throw error
    }
  }

  private fun stopRingback() {
    ringback?.apply {
      setOnPreparedListener(null)
      setOnErrorListener(null)
      release()
    }
    ringback = null
  }

  fun answered() {
    if (ended || connectedAt != 0L) return
    stopRingback()
    connectedAt = System.currentTimeMillis()
    service?.refresh(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) activateIfReady()
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun activateIfReady() {
    val session = control ?: return
    if (ended || activationRequested || connectedAt == 0L) return
    activationRequested = true
    job.launch {
      try {
        if (session.setActive() is CallControlResult.Error) finish(external = true)
      } catch (cancelled: CancellationException) {
        throw cancelled
      } catch (_: Exception) {
        finish(external = true)
      }
    }
  }

  @RequiresApi(Build.VERSION_CODES.O)
  @android.annotation.SuppressLint("WakelockTimeout") // Telecom teardown owns this sensor policy.
  private fun routeChanged() {
    if (ended) return
    proximity?.let { lock ->
      if (routes?.atEar == true && !lock.isHeld) lock.acquire()
      else if (routes?.atEar != true && lock.isHeld) lock.release()
    }
    if (routes?.audioReady != true) return
    completeAdmissionIfReady()
    emit("onAudioRoute", mapOf("id" to id, "speaker" to speakerOn, "canSwitch" to canSwitchSpeaker))
    service?.refresh(this)
  }

  fun setSpeaker(enabled: Boolean) {
    if (!ended && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) routes?.setSpeaker(enabled)
  }

  fun toggleSpeaker() {
    if (!ended && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) routes?.toggle()
  }

  fun applySystemMute(value: Boolean) {
    if (ended || muted == value) return
    setLocalMute(value)
    emit("onMuteCall", mapOf("id" to id, "muted" to value))
  }

  fun setLocalMute(value: Boolean) {
    if (ended || value == muted) return
    muted = value
    service?.refresh(this)
  }

  fun finish(external: Boolean = false, platformEnded: Boolean = false, cause: Throwable? = null) {
    if (ended) return
    ended = true
    proximity?.let { if (it.isHeld) it.release() }
    stopRingback()
    if (current === this) current = null
    service?.release(this)
    val wasAdmitted = admitted.isCompleted
    if (!wasAdmitted) admitted.completeExceptionally(cause ?: CancellationException("Call ended before admission"))
    if (external && wasAdmitted) emit("onEndCall", mapOf("id" to id))
    if (!submitted) job.cancel()
    if (!platformEnded && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      control?.let { call ->
        job.launch { call.disconnect(DisconnectCause(DisconnectCause.LOCAL)) }
      }
    }
  }
}
