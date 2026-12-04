// The only hand-written Kotlin of the native Gemies app. Everything else is `.bloom`, compiled.
//
// Bloom's generated MainActivity wraps the app in `BloomThemeProvider { }` with the system's
// scheme and Bloom's default colour, and the `.bloom` language has no way yet to set the theme
// of the whole app on Kotlin (`.colorScheme`/`.colorPreset` are written into the emitted code but
// the runtime has no parameter for them: docs/native-migration.md, "Huecos de Bloom", gap 1).
// This composable is what the build puts in its place (scripts/build-android.sh rewrites that one
// call): it reads the person's settings, which `Settings/Preferences.bloom` owns, and gives
// Bloom's provider the scheme and the colour; it also quiets Bloom's press haptics when the person
// turned them off, and keeps the system bars' icons readable on the chosen scheme.
package ai.gemies.nativehost

import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import bloom.gemies.settings.Preferences__shared
import so.oxy.bloom.ui.BloomThemeProvider

private object NoHaptics : HapticFeedback {
  override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {}
}

@Composable
fun GemiesAppearance(content: @Composable () -> Unit) {
  // Reading the store's fields in composition is what redraws the app when one changes.
  val settings = Preferences__shared
  val dark = when (settings.appearance) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
  }
  val activity = LocalContext.current as? ComponentActivity
  SideEffect {
    val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }
    activity?.enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
  }
  val haptics = LocalHapticFeedback.current
  CompositionLocalProvider(LocalHapticFeedback provides if (settings.haptics) haptics else NoHaptics) {
    BloomThemeProvider(preset = settings.accent, dark = dark, content = content)
  }
}
