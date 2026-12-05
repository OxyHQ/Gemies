/**
 * `GET /webhooks/twilio/media`: the WebSocket Twilio opens for a placed call (Media Streams), both
 * directions of its audio as 8 kHz G.711 µ-law, which Kaana's realtime session takes as it is.
 *
 * ## Who may stream
 *
 * The handshake must carry Twilio's signature for this URL, or it is refused before it becomes a
 * socket; without Twilio configured every handshake is refused. Then the stream names a call and
 * presents a token only this deployment can derive
 * (`provider.mediaToken`), from the account Gemies uses, for the Twilio call that row placed, while
 * it is ringing. The first stream claims the row (`claimPhoneCall`); a second finds nothing to
 * claim.
 */

import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { findCallById, type CallRow } from '../../../db/calls/callRepository.js';
import { isPhoneChannel } from '../../../domain/call.js';
import { getDb } from '../../../db/index.js';
import { log } from '../../logger.js';
import type { VoiceClientSink } from '../../voice/call-contract.js';
import type { VoiceCall } from '../../voice/call.js';
import { decodeAssistantAudioFrame, type SequencedVoiceEvent } from '../../voice/protocol.js';
import type { WebSocketRoute } from '../../websocket-upgrades.js';
import { watchFunds } from '../phone-ledger.js';
import { phoneVoiceCall } from '../phone-session.js';
import { phoneProvider, safeEqual, type PhoneProvider } from './provider.js';
import { MEDIA_STREAM_PATH, mediaStreamUrl } from './twiml.js';

const MAX_PAYLOAD_BYTES = 64 * 1024;
/** A stream that has not said who it is by then is not Twilio. */
const START_TIMEOUT_MS = 10_000;
/** µ-law at 8 kHz: one byte a sample. */
const ULAW_BYTES_PER_MS = 8;

/** Calls whose audio this task carries, to end them when it shuts down. */
const live = new Set<VoiceCall>();

export interface MediaSocketOptions {
  provider?: () => PhoneProvider | null;
  /** The voice call for a row; tests give one wired to the Kaana fake. */
  voiceCall?: typeof phoneVoiceCall;
  findCall?: (id: string) => Promise<CallRow | null>;
}

interface StartMessage {
  readonly streamSid: string;
  readonly start: {
    readonly accountSid: string;
    readonly callSid: string;
    readonly customParameters?: Record<string, string>;
  };
}

function handleStream(ws: WebSocket, options: MediaSocketOptions): void {
  const providerOf = options.provider ?? phoneProvider;
  const voiceCallOf = options.voiceCall ?? phoneVoiceCall;
  const findCall = options.findCall ?? ((id) => findCallById(getDb(), id));
  let streamSid: string | null = null;
  let voice: VoiceCall | null = null;
  let opening = false;
  /** The assistant item being sent, and when its first audio left. */
  let speaking: { itemId: string; since: number; sentMs: number } | null = null;

  const send = (message: object) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ...message, streamSid }));
  };
  const timeout = setTimeout(() => ws.close(1008, 'no start'), START_TIMEOUT_MS);
  timeout.unref?.();

  const sink: VoiceClientSink = {
    sendEvent(event: SequencedVoiceEvent) {
      // The other end spoke over the gemie: drop what Twilio has not played yet.
      if (event.type === 'user.speech_started' && speaking) {
        send({ event: 'clear' });
        voice?.onPlaybackInterrupted(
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
      speaking.sentMs += decoded.pcm.byteLength / ULAW_BYTES_PER_MS;
      send({ event: 'media', media: { payload: Buffer.from(decoded.pcm).toString('base64') } });
    },
    close() {
      // Twilio moves past <Connect> to <Hangup/> when the stream closes.
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, 'call ended');
    },
  };

  async function start(message: StartMessage): Promise<void> {
    const provider = providerOf();
    const { callId, token } = message.start.customParameters ?? {};
    const refuse = (why: string) => {
      log.voice.warn({ why }, 'A phone media stream was refused');
      ws.close(1008, 'refused');
    };
    if (!provider || !callId || !token) return refuse('not-configured-or-unnamed');
    if (message.start.accountSid !== provider.accountSid) return refuse('account');
    if (!safeEqual(token, provider.mediaToken(callId))) return refuse('token');
    const call = await findCall(callId);
    if (!call || !isPhoneChannel(call.channel) || call.status !== 'ringing') return refuse('call');
    // Twilio may connect before `createCall` has answered with the sid.
    if (call.providerCallSid && call.providerCallSid !== message.start.callSid)
      return refuse('call-sid');
    if (ws.readyState !== WebSocket.OPEN) return;
    streamSid = message.streamSid;
    const session = voiceCallOf(call);
    voice = session.voice;
    live.add(voice);
    void voice.ended.finally(() => live.delete(session.voice));
    voice.attach(sink);
    // The hold is extended while the line is up; when it cannot be, the gemie says so and hangs up.
    const stopWatching = watchFunds(call, voice);
    void voice.ended.finally(stopWatching);
    await voice.open(session.start);
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let message: { event?: string; media?: { payload?: string } };
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (message.event === 'start' && !opening) {
      opening = true;
      clearTimeout(timeout);
      void start(message as unknown as StartMessage).catch((err: unknown) => {
        log.voice.error({ err }, 'A phone call could not start speaking');
        ws.close(1011, 'failed');
      });
    } else if (message.event === 'media' && voice && typeof message.media?.payload === 'string') {
      voice.onClientAudio(Buffer.from(message.media.payload, 'base64'));
    } else if (message.event === 'stop') {
      void voice?.end('hangup', undefined, 'remote_hangup');
    }
  });

  ws.on('close', () => {
    clearTimeout(timeout);
    // The line is gone: there is nobody to keep the session for.
    void voice?.end('hangup', undefined, 'remote_hangup');
  });
  ws.on('error', (err) => log.voice.warn({ err }, 'Phone media socket error'));
}

const refusal = (status: string) =>
  `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`;

/**
 * Twilio signs a Media Streams handshake over the stream's `wss://` URL, with no fields. Its own
 * documentation says some handshakes are signed with a trailing slash added, so both are Twilio's.
 */
function signedByTwilio(request: http.IncomingMessage, provider: PhoneProvider): boolean {
  const signature = request.headers['x-twilio-signature'];
  if (typeof signature !== 'string' || signature === '') return false;
  const url = mediaStreamUrl(provider.publicUrl);
  return [url, `${url}/`].some((signed) => provider.verifySignature(signed, {}, signature));
}

/** The route, for the one upgrade router (`lib/websocket-upgrades.ts`). */
export function phoneMediaRoute(options: MediaSocketOptions = {}): WebSocketRoute {
  const providerOf = options.provider ?? phoneProvider;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  wss.on('connection', (ws: WebSocket) => handleStream(ws, options));
  const refuse = (socket: Duplex, status: string, why: string) => {
    log.voice.warn({ why }, 'A phone media stream handshake was refused');
    socket.end(refusal(status));
  };
  return {
    path: MEDIA_STREAM_PATH,
    handleUpgrade: (request, socket, head) => {
      const provider = providerOf();
      if (!provider) return refuse(socket, '503 Service Unavailable', 'not-configured');
      if (!signedByTwilio(request, provider)) return refuse(socket, '403 Forbidden', 'signature');
      wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
    },
  };
}

/** Shutdown: every phone call this task carries ends, which hangs the line up. */
export async function shutdownPhoneCalls(): Promise<void> {
  const calls = [...live];
  live.clear();
  await Promise.all(calls.map((call) => call.end('server-shutdown')));
}
