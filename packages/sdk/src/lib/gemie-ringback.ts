import type { AudioPlayer } from 'expo-audio';
import { loadExpoAudio } from './deferred/expo-audio';

/**
 * The outgoing tone the Pixel synthesizes locally (ToneGenerator TONE_SUP_RINGTONE,
 * CEPT). The bundled cycle has 1 second at 425 Hz and 4 seconds of silence.
 * Each attempt owns its own player, including a cancellation while the module loads.
 */
export function startGemieRingback(): () => void {
  let stopped = false;
  let player: AudioPlayer | undefined;
  const stop = () => {
    stopped = true;
    const current = player;
    player = undefined;
    current?.release();
  };
  void loadExpoAudio()
    .then(({ createAudioPlayer }) => {
      if (stopped) return;
      player = createAudioPlayer(require('./voice/gemie-ringback.wav'), {
        keepAudioSessionActive: true,
        allowsExternalPlayback: false,
      });
      player.loop = true;
      player.play();
    })
    .catch(stop);
  return stop;
}
