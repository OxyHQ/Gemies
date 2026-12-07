/**
 * One phone call on LiveKit: the gemie's voice session wired to the one telephone participant of a
 * room. The audio is the in-app voice path's (PCM16 at 24 kHz), so the session is the same
 * `VoiceCall` that serves the gemie everywhere else; only the transport differs from Twilio's
 * (`../../twilio/media-socket.ts`).
 */

import { findCallById, setCallUsage } from '../../../../db/calls/callRepository.js';
import { getDb } from '../../../../db/index.js';
import { log } from '../../../logger.js';
import type { VoiceClientSink } from '../../../voice/call-contract.js';
import type { VoiceCall } from '../../../voice/call.js';
import { decodeAssistantAudioFrame, type SequencedVoiceEvent } from '../../../voice/protocol.js';
import type { CallRow } from '../../../../db/calls/callRepository.js';
import { OPEN_CALL_STATUSES, type CallStatus } from '../../../../domain/call.js';
import { settlePhoneCall } from '../../phone-billing.js';
import { endPhoneCall } from '../../phone-channel.js';
import { watchFunds } from '../../phone-ledger.js';
import { liveKitDeps } from './deps.js';
import type { RoomLink } from './link.js';
import { livekitMeter } from './meter.js';

/** PCM16 mono at 24 kHz: 48 bytes a millisecond. */
const BYTES_PER_MS = 48;

/** The calls this task carries, to end them when it shuts down or a hang-up arrives here. */
const live = new Map<string, VoiceCall>();

/** Hang up a call this task is carrying. `false` when it is not this task's. */
export async function endLocalCall(callId: string): Promise<boolean> {
  const voice = live.get(callId);
  if (!voice) return false;
  await voice.end('hangup', undefined, 'gemie_hangup');
  return true;
}

export async function shutdownLiveKitCalls(): Promise<void> {
  const calls = [...live.values()];
  live.clear();
  await Promise.all(calls.map((call) => call.end('server-shutdown')));
}

/**
 * The call is over on the line: end its row if nobody has, and settle what it used. Safe to call
 * from every place that learns of the end (the voice session, LiveKit's `room_finished`, the sweep):
 * the usage is written once and the hold is settled once.
 */
export async function settleLiveKitCall(callId: string): Promise<void> {
  const db = getDb();
  let call = await findCallById(db, callId);
  if (!call) return;
  if ((OPEN_CALL_STATUSES as readonly CallStatus[]).includes(call.status)) {
    await endPhoneCall(call.id, 'ended', 'remote_hangup', 'provider');
    call = (await findCallById(db, callId)) ?? call;
  }
  const seconds =
    call.answeredAt && call.endedAt
      ? Math.max(0, Math.round((call.endedAt.getTime() - call.answeredAt.getTime()) / 1000))
      : 0;
  const usage = livekitMeter({ durationSeconds: seconds, providerUsdPerMinute: call.usdPerMinute });
  await setCallUsage(db, call.id, usage);
  await settlePhoneCall(call.id, usage.billableSeconds);
}

export interface SpeakOptions {
  /** Called once the call is over on the line, after the room is down. */
  readonly onEnded?: () => Promise<void>;
}

/**
 * Speak on the line. The voice session opens only once the line is answered, so the gemie never
 * talks into a ringing phone.
 */
export async function speakOnLine(
  call: CallRow,
  link: RoomLink,
  options: SpeakOptions = {},
): Promise<void> {
  const deps = liveKitDeps();
  const session = deps.voiceCall(call, { audio: 'pcm16_24khz' });
  const voice = session.voice;
  let speaking: { itemId: string; since: number; sentMs: number } | null = null;

  const sink: VoiceClientSink = {
    sendEvent(event: SequencedVoiceEvent) {
      // The other end spoke over the gemie: drop what has not been played yet.
      if (event.type === 'user.speech_started' && speaking) {
        link.clearOutput();
        voice.onPlaybackInterrupted(
          speaking.itemId,
          Math.min(Date.now() - speaking.since, speaking.sentMs),
        );
        speaking = null;
      }
    },
    sendAudio(frame) {
      const decoded = decodeAssistantAudioFrame(frame);
      if (!decoded) return;
      if (speaking?.itemId !== decoded.itemId)
        speaking = { itemId: decoded.itemId, since: Date.now(), sentMs: 0 };
      speaking.sentMs += decoded.pcm.byteLength / BYTES_PER_MS;
      link.sendAudio(decoded.pcm);
    },
    close() {
      void link.close();
    },
  };

  live.set(call.id, voice);
  link.onPeerAudio((pcm) => voice.onClientAudio(pcm));
  link.onPeerGone((why) => {
    // Somebody who is not the call's one telephone participant joined: the call ends at once.
    void voice.end('hangup', undefined, why === 'intruder' ? 'error' : 'remote_hangup');
  });
  voice.attach(sink);
  // The hold is extended while the line is up; when it cannot be, the gemie says so and hangs up.
  const stopWatching = watchFunds(call, voice);
  void voice.ended
    .catch(() => undefined)
    .then(async () => {
      stopWatching();
      live.delete(call.id);
      await link.close();
      await options.onEnded?.();
      await settleLiveKitCall(call.id);
    })
    .catch((err: unknown) =>
      log.voice.warn({ err, callId: call.id }, 'A LiveKit call could not be settled'),
    );
  await voice.open(session.start);
}
