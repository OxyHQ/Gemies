/**
 * What a voice call is bound by and what it needs from the world: the product
 * limits (ADR 0017 §3), the upstream session's ceilings, the end-reason map and
 * the shapes `VoiceCall` takes (client sink, environment, start). `call.ts`
 * re-exports the public ones.
 */
import type { VoiceCallEndReason } from '../../db/schema/voice.js';
import type { CallEndReason, CallSpeaker } from '../../domain/call.js';
import type { PrefetchedTurnInputs, TurnIdentity } from '../chat/turn-inputs.js';
import type { AppendedMessage } from '../conversation-saver.js';
import type { KaanaClient } from '../kaana/port.js';
import type { startCall } from './call-registry.js';
import type { VoiceCreditDeps } from './credits.js';
import {
  type ProductVoice,
  type SequencedVoiceEvent,
  VOICE_BYTES_PER_MS,
  type VoiceCloseReason,
} from './protocol.js';
import type { HistoryMessage, VoiceTurnContext, VoiceTurnInput } from './turn.js';

/**
 * Alia's product rules for every call (ADR 0017 §3, "Limits"). Not capacity
 * limits: concurrency and spend are the Alia app's policy in Oxy Console.
 */
export interface VoiceCallLimits {
  readonly maxDurationMs: number;
  readonly idleTimeoutMs: number;
  /** The client is told this long before the duration ends. */
  readonly warningBeforeMs: number;
  /** A dropped socket may resume within this. */
  readonly resumeWindowMs: number;
  /** How long an interrupted answer waits for the client's played milliseconds. */
  readonly interruptWaitMs: number;
  /**
   * How long a person's turn waits, after its last event, for its transcript
   * before what it has is stored (nothing, when it has none): a transcription
   * that failed sends no `transcript.done`, and the turn must not hold the
   * exchange behind it.
   */
  readonly userTranscriptWaitMs: number;
  readonly creditCheckMs: number;
  /** New upstream sessions one call may open after the first. */
  readonly maxReopens: number;
  /** Events kept for a resume. */
  readonly replayEvents: number;
  /** After the gemie's goodbye has played, how long before it hangs up. */
  readonly hangupGraceMs: number;
  /** How long a hang-up waits for a goodbye that never comes. */
  readonly goodbyeWaitMs: number;
}

export const VOICE_CALL_LIMITS: VoiceCallLimits = {
  maxDurationMs: 30 * 60_000,
  idleTimeoutMs: 2 * 60_000,
  warningBeforeMs: 60_000,
  resumeWindowMs: 30_000,
  interruptWaitMs: 1_500,
  userTranscriptWaitMs: 8_000,
  creditCheckMs: 15_000,
  maxReopens: 2,
  replayEvents: 500,
  hangupGraceMs: 1_000,
  goodbyeWaitMs: 10_000,
};

/** The upstream session's ceilings, signed per session (ADR 0017 §3 table). */
export function sessionLimits(maxDurationMs: number, idleTimeoutMs: number) {
  const audioBytes = Math.ceil((maxDurationMs * VOICE_BYTES_PER_MS) / 1000) * 1000;
  return {
    maxDurationMs,
    idleTimeoutMs: Math.min(idleTimeoutMs, maxDurationMs),
    maxInputAudioBytes: audioBytes,
    maxOutputAudioBytes: audioBytes,
    maxResponses: 500,
  };
}

export const END_REASON: Readonly<Record<VoiceCloseReason, VoiceCallEndReason>> = {
  hangup: 'hangup',
  'call-moved-elsewhere': 'moved_elsewhere',
  'max-duration': 'max_duration',
  'idle-timeout': 'idle_timeout',
  'credits-exhausted': 'credits_exhausted',
  error: 'error',
  'server-shutdown': 'server_shutdown',
};

/* -------------------------------------------------------------------------- */
/*  What the call needs from the world                                         */
/* -------------------------------------------------------------------------- */

/** The client end of a call: the socket, or nothing while it is away. */
export interface VoiceClientSink {
  sendEvent(event: SequencedVoiceEvent): void;
  sendAudio(frame: Uint8Array): void;
  close(): void;
}

export interface VoiceCallEnvironment {
  readonly kaana: KaanaClient | null;
  prefetch(identity: TurnIdentity): Promise<PrefetchedTurnInputs>;
  readonly credits?: VoiceCreditDeps;
  startCall: typeof startCall;
  finishCall(callId: string, reason: VoiceCallEndReason): Promise<void>;
  loadHistory(oxyUserId: string, conversationId: string): Promise<HistoryMessage[]>;
  /**
   * The members of a group conversation (ADR 0025), none for any other. A call has one gemie, and
   * a group's turns are its members': a call there would answer as the default gemie, Alia, and
   * write her transcript into their conversation.
   */
  groupMembers(oxyUserId: string, conversationId: string): Promise<readonly string[]>;
  buildTurn(input: VoiceTurnInput): Promise<VoiceTurnContext>;
  persist(params: {
    userId: string;
    conversationId: string;
    messages: readonly AppendedMessage[];
    agentId?: string;
    titleOnInsert: string;
  }): Promise<void>;
  titleConversation(oxyUserId: string, conversationId: string, firstUserText: string): void;
  /** The calls gemies place (docs/calls-api.md), as far as a voice session needs them. */
  readonly gemieCalls: {
    /** Claim the ringing call this session answers; `null` when it cannot be. */
    answer(input: {
      readonly id: string;
      readonly oxyUserId: string;
      readonly agentId: string;
      readonly conversationId: string;
      readonly voiceCallId: string;
    }): Promise<{
      readonly id: string;
      readonly purpose: string | null;
      /** A phone call: the rule that makes the gemie say it is an AI first. */
      readonly opening?: string;
    } | null>;
    record(
      callId: string,
      entries: ReadonlyArray<{ id: string; speaker: CallSpeaker; text: string }>,
    ): Promise<void>;
    finish(callId: string, status: 'ended' | 'failed', reason: CallEndReason): Promise<void>;
  };
  recordAnalytics(record: {
    oxyUserId: string;
    conversationId: string;
    model: string;
    resolvedModelReference: string | null;
    latencyMs: number;
    errorClass: string | null;
  }): Promise<void>;
}

export type VoiceAudioFormat = 'pcm16_24khz' | 'g711_ulaw';

/** How many bytes one millisecond of each format takes, mono. */
export const BYTES_PER_MS: Readonly<Record<VoiceAudioFormat, number>> = {
  pcm16_24khz: VOICE_BYTES_PER_MS,
  g711_ulaw: 8,
};

export interface VoiceCallStart {
  readonly conversationId: string;
  readonly agentId?: string;
  readonly voice: ProductVoice;
  readonly locale: string;
  /** The app the call comes from, by the socket's verified app assertion (ADR 0021), or `null`. */
  readonly surfaceApplicationId: string | null;
  /** The ringing call from the gemie that this session answers. */
  readonly callId?: string;
  /** The audio both ways. Absent: the app's PCM16 at 24 kHz. A telephone line is µ-law at 8 kHz. */
  readonly audio?: VoiceAudioFormat;
}
