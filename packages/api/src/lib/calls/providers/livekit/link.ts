/**
 * The gemie in a LiveKit room, as the voice session sees it: audio in from the one telephone
 * participant, audio out to it, and when that participant goes.
 *
 * {@link RoomLink} is the seam. {@link connectRoomLink} is the real one (`@livekit/rtc-node`,
 * loaded on first use so a deployment that never places a LiveKit call never loads a native
 * module); suites give the bridge a fake.
 *
 * ## Who may be in the room
 *
 * Exactly two participants: the gemie and the one SIP participant of the call. The room is created
 * with `maxParticipants: 2`, the gemie's token can join that room only and administers nothing, and
 * the link treats anybody who joins that is neither the gemie nor a SIP participant as an
 * intruder: it asks for them to be removed and ends the call. Nothing here ever adds a person.
 */

import { AccessToken } from 'livekit-server-sdk';
import type { LiveKitConfig } from './config.js';

/** PCM16 mono at this rate, both directions: what the voice session speaks. */
export const LINK_SAMPLE_RATE = 24_000;

export type PeerGone = 'hangup' | 'intruder' | 'room_closed';

export interface RoomLink {
  /** Resolves once the telephone participant is in the room and its call is answered. */
  waitForAnswer(timeoutMs: number): Promise<void>;
  /** PCM16 at {@link LINK_SAMPLE_RATE}, as the callee speaks. */
  onPeerAudio(listener: (pcm: Uint8Array) => void): void;
  /** Speak into the line. PCM16 at {@link LINK_SAMPLE_RATE}. */
  sendAudio(pcm: Uint8Array): void;
  /** Drop what has been queued to say and not yet played (the callee spoke over the gemie). */
  clearOutput(): void;
  onPeerGone(listener: (why: PeerGone) => void): void;
  close(): Promise<void>;
}

export interface RoomLinkRequest {
  readonly config: LiveKitConfig;
  readonly roomName: string;
  /** The gemie's identity in the room. */
  readonly identity: string;
  /** Asked to remove a participant that should not be there. */
  readonly removeParticipant: (identity: string) => Promise<void>;
}

export type RoomLinkFactory = (request: RoomLinkRequest) => Promise<RoomLink>;

/** The gemie's token: this room only, to speak and listen, and nothing else. */
export async function gemieToken(request: RoomLinkRequest): Promise<string> {
  const token = new AccessToken(request.config.apiKey, request.config.apiSecret, {
    identity: request.identity,
    ttl: '1h',
  });
  token.addGrant({
    room: request.roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  });
  return token.toJwt();
}

export const connectRoomLink: RoomLinkFactory = async (request) => {
  const rtc = await import('@livekit/rtc-node');
  const room = new rtc.Room();
  const audioListeners: Array<(pcm: Uint8Array) => void> = [];
  const goneListeners: Array<(why: PeerGone) => void> = [];
  let markAnswered: () => void = () => undefined;
  let closed = false;
  let peerIdentity: string | null = null;

  const gone = (why: PeerGone) => {
    if (closed) return;
    for (const listener of goneListeners) listener(why);
  };
  const isAnswered = (attributes: Record<string, string>) =>
    attributes['sip.callStatus'] === 'active';
  const answeredPromise = new Promise<void>((resolve) => {
    markAnswered = resolve;
  });

  room.on(rtc.RoomEvent.ParticipantConnected, (participant) => {
    if (participant.kind === rtc.ParticipantKind.SIP) {
      peerIdentity = participant.identity;
      if (isAnswered(participant.attributes)) markAnswered();
      return;
    }
    // Neither the gemie nor the call's telephone participant: never a person in this room.
    void request.removeParticipant(participant.identity).catch(() => undefined);
    gone('intruder');
  });
  room.on(rtc.RoomEvent.ParticipantAttributesChanged, (changed, participant) => {
    if (participant.kind !== rtc.ParticipantKind.SIP) return;
    if (isAnswered({ ...participant.attributes, ...changed })) markAnswered();
    if (changed['sip.callStatus'] === 'hangup') gone('hangup');
  });
  room.on(rtc.RoomEvent.ParticipantDisconnected, (participant) => {
    if (participant.identity === peerIdentity) gone('hangup');
  });
  room.on(rtc.RoomEvent.Disconnected, () => gone('room_closed'));
  room.on(rtc.RoomEvent.TrackSubscribed, (track, _publication, participant) => {
    // Only the telephone participant's audio is ever heard.
    if (participant.kind !== rtc.ParticipantKind.SIP || track.kind !== rtc.TrackKind.KIND_AUDIO)
      return;
    void (async () => {
      const stream = new rtc.AudioStream(track, LINK_SAMPLE_RATE, 1);
      const reader = stream.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || closed) return;
          const bytes = new Uint8Array(
            value.data.buffer,
            value.data.byteOffset,
            value.data.byteLength,
          );
          for (const listener of audioListeners) listener(bytes);
        }
      } finally {
        reader.releaseLock();
      }
    })().catch(() => undefined);
  });

  await room.connect(request.config.wsUrl, await gemieToken(request), {
    autoSubscribe: true,
    dynacast: false,
  });
  const source = new rtc.AudioSource(LINK_SAMPLE_RATE, 1);
  const track = rtc.LocalAudioTrack.createAudioTrack('gemie', source);
  await room.localParticipant?.publishTrack(
    track,
    new rtc.TrackPublishOptions({ source: rtc.TrackSource.SOURCE_MICROPHONE }),
  );
  // The telephone participant may be in the room already.
  for (const participant of room.remoteParticipants.values())
    if (participant.kind === rtc.ParticipantKind.SIP) {
      peerIdentity = participant.identity;
      if (isAnswered(participant.attributes)) markAnswered();
    }

  return {
    async waitForAnswer(timeoutMs) {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          answeredPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('The call was not answered')), timeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    onPeerAudio: (listener) => audioListeners.push(listener),
    sendAudio(pcm) {
      if (closed) return;
      const samples = new Int16Array(
        pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength - (pcm.byteLength % 2)),
      );
      void source
        .captureFrame(new rtc.AudioFrame(samples, LINK_SAMPLE_RATE, 1, samples.length))
        .catch(() => undefined);
    },
    clearOutput: () => source.clearQueue(),
    onPeerGone: (listener) => goneListeners.push(listener),
    async close() {
      if (closed) return;
      closed = true;
      await room.disconnect().catch(() => undefined);
      await source.close().catch(() => undefined);
    },
  };
};
