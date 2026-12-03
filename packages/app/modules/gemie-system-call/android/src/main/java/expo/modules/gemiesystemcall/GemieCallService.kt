package expo.modules.gemiesystemcall

import android.Manifest
import android.app.Notification
import android.app.Person
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat

/** A quiet, user-visible phoneCall foreground service keeps the existing call and its microphone alive. */
class GemieCallService : Service() {
  companion object {
    private const val CHANNEL = "gemie_calls"
    private const val NOTIFICATION = 0x474d43
    private const val TOGGLE_SPEAKER = "gemie.call.SPEAKER"
    private const val TOGGLE_MIC = "gemie.call.MICROPHONE"
    private const val HANG_UP = "gemie.call.END"

    internal fun startIntent(context: Context, id: String, name: String) =
      Intent(context, GemieCallService::class.java)
        .setData(Uri.fromParts("gemie-call", id, null))
        .putExtra("name", name)
  }

  private var call: GemieCall? = null
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.data?.schemeSpecificPart
    val live = GemieCall.current
    if (intent?.action != null) {
      if (live != null && live.id == id) {
        when (intent.action) {
          HANG_UP -> live.finish(external = true)
          TOGGLE_SPEAKER -> live.toggleSpeaker()
          TOGGLE_MIC -> live.applySystemMute(!live.muted)
        }
      }
      if (GemieCall.current == null) stopSelf(startId)
      return START_NOT_STICKY
    }
    if (live == null) {
      // The user canceled between startForegroundService() and delivery of its intent.
      if (id != null) promote(id, intent.getStringExtra("name") ?: "Gemie", null)
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf(startId)
      return START_NOT_STICKY
    }
    call = live
    live.service = this
    refresh(live)
    return START_NOT_STICKY
  }

  internal fun refresh(live: GemieCall) {
    if (call !== live) return
    try {
      promote(live.id, live.name, live)
      live.foregroundReady()
    } catch (error: SecurityException) {
      // Android can withdraw microphone/foreground privileges during setup.
      live.finish(external = true, cause = error)
    }
  }

  private fun promote(id: String, name: String, live: GemieCall?) {
    val connectedAt = live?.connectedAt ?: 0L
    val muted = live?.muted == true
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(NotificationChannel(
        CHANNEL, getString(R.string.gemie_call_channel), NotificationManager.IMPORTANCE_LOW,
      ).apply { setSound(null, null) })
    }
    fun actionIntent(action: String): PendingIntent =
      PendingIntent.getService(this, 0, startIntent(this, id, name).setAction(action),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    // Every service start comes from GemieCall.start, which requires Telecom (Android 8+).
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val notification = Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_gemie_call)
      .setContentTitle(name)
      .setCategory(Notification.CATEGORY_CALL)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(connectedAt != 0L)
      .setUsesChronometer(connectedAt != 0L)
    fun action(icon: Int, label: Int, intent: PendingIntent?): Notification.Action =
      Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), intent).build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val person = Person.Builder().setName(name).build()
      // Platform CallStyle inserts Hang up first and preserves both additional action slots.
      notification.setStyle(Notification.CallStyle.forOngoingCall(person, actionIntent(HANG_UP)))
        .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    } else {
      notification.addAction(action(R.drawable.ic_gemie_call, R.string.gemie_hang_up, actionIntent(HANG_UP)))
    }
    if (live != null) {
      notification.addAction(action(
        if (live.speakerOn) R.drawable.ic_gemie_speaker_on else R.drawable.ic_gemie_speaker,
        if (live.speakerOn) R.string.gemie_speaker_off else R.string.gemie_speaker,
        if (live.canSwitchSpeaker) actionIntent(TOGGLE_SPEAKER) else null,
      ))
      notification.addAction(action(
        if (muted) R.drawable.ic_gemie_mic_off else R.drawable.ic_gemie_mic,
        if (muted) R.string.gemie_mic_on else R.string.gemie_mic,
        actionIntent(TOGGLE_MIC),
      ))
    }
    if (connectedAt != 0L) notification.setWhen(connectedAt)
    else notification.setContentText(getString(R.string.gemie_call_dialing))
    if (muted) notification.setSubText(getString(R.string.gemie_call_muted))
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      notification.setContentIntent(PendingIntent.getActivity(this, 0, launch,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    }
    var types = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
      ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL else 0
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
      checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
    }
    ServiceCompat.startForeground(this, NOTIFICATION, notification.build(), types)
  }

  internal fun release(live: GemieCall) {
    if (call !== live) return
    live.service = null
    call = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    val old = call
    call = null
    old?.service = null
    old?.finish(external = true)
    super.onDestroy()
  }
}
