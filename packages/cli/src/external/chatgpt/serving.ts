/**
 * The daemon's ChatGPT side (Gemies ADR 0047): receives `chatgpt-turn` frames and answers them with
 * the person's own plan, but only when every gate holds. Nothing here touches OpenAI before the gates
 * pass: a refused turn costs the person nothing and sends nothing anywhere.
 *
 * The gates, all required: local consent is active (re-read from disk for each turn and on an
 * interval, so `gemies consent --revoke` takes effect within seconds), Gemies last said consent is
 * active, the turn is the owner's own one-to-one chat (`origin === 'owner-dm'`), it is for the
 * paired owner (`userId`), and this computer is signed in.
 */
import type { ChatTurn, DaemonFrame } from '../types.js';
import { ChatgptTurnError, type ChatgptErrorCode } from './errors.js';
import type { ChatgptRelay } from './relay.js';

/** How many ChatGPT turns run at once; a third is told `busy`. */
export const MAX_CONCURRENT_TURNS = 2;
export const DEFAULT_CONSENT_POLL_MS = 3000;

export interface ChatgptLocalState {
  /** This computer's consent is on (and for the current consent version). */
  readonly consentActive: boolean;
  /** The Oxy user id of the agent's owner, from pairing. */
  readonly ownerUserId?: string;
}

/** What `gemies status` shows about this agent's ChatGPT side. */
export interface ChatgptStatus {
  readonly signedIn: boolean;
  readonly localConsent: boolean;
  /** Gemies' last word on consent; null before it has said anything. */
  readonly serverConsent: boolean | null;
  readonly lastError?: {
    readonly code: ChatgptErrorCode;
    readonly message: string;
    readonly at: string;
  };
}

export interface ChatgptDaemonOptions {
  readonly relay: ChatgptRelay;
  /** Read afresh for every turn and on every poll: never cached. */
  readonly local: () => ChatgptLocalState;
  readonly consentPollMs?: number;
  readonly maxConcurrent?: number;
  readonly onStatus?: (status: ChatgptStatus) => void;
  readonly now?: () => number;
}

export interface ChatgptTurnFrame {
  readonly turnId: string;
  readonly origin: string;
  readonly userId: string;
  readonly instructions?: string;
  readonly input: readonly ChatTurn[];
}

export interface GateInput {
  readonly local: ChatgptLocalState;
  readonly serverConsent: boolean | null;
  readonly signedIn: boolean;
  readonly frame: Pick<ChatgptTurnFrame, 'origin' | 'userId'>;
}

const REFUSALS: Record<
  'consent_inactive' | 'origin_refused' | 'user_mismatch' | 'signin_required',
  string
> = {
  consent_inactive:
    'ChatGPT consent is off. Turn it on in Gemies Settings and with `gemies consent --grant` on this computer.',
  origin_refused: 'This daemon answers only your own one-to-one chat turns.',
  user_mismatch: 'This turn is not for the person who owns this connection.',
  signin_required:
    'This computer is signed out of ChatGPT. Run `gemies connect <code> --cli chatgpt` to sign in.',
};

/** The first gate that fails, or null when the turn may run. Pure: no I/O, no OpenAI. */
export function gateChatgptTurn(input: GateInput): ChatgptTurnError | null {
  const fail = (code: keyof typeof REFUSALS) => new ChatgptTurnError(code, REFUSALS[code]);
  if (!input.local.consentActive || input.serverConsent !== true) return fail('consent_inactive');
  if (input.frame.origin !== 'owner-dm') return fail('origin_refused');
  if (!input.local.ownerUserId || input.frame.userId !== input.local.ownerUserId) {
    return fail('user_mismatch');
  }
  if (!input.signedIn) return fail('signin_required');
  return null;
}

export interface ChatgptServing {
  /** The socket authenticated; Gemies says whether the person's consent is on. */
  authenticated(consent: { active: boolean } | undefined): void;
  /** The socket went away: nothing in flight can be answered any more. */
  connectionLost(): void;
  serverConsent(active: boolean): void;
  turn(frame: ChatgptTurnFrame): void;
  cancel(turnId: string): void;
  status(): ChatgptStatus;
  stop(): void;
}

export function createChatgptServing(
  options: ChatgptDaemonOptions & {
    /** Sends on the current socket; a no-op while there is none. */
    readonly send: (frame: DaemonFrame) => void;
    readonly log: (message: string) => void;
  },
): ChatgptServing {
  const now = options.now ?? Date.now;
  const limit = options.maxConcurrent ?? MAX_CONCURRENT_TURNS;
  const active = new Map<string, AbortController>();
  /** Turns cut short because consent was taken back, so they end with that, not as a cancel. */
  const revoked = new Set<string>();
  let server: boolean | null = null;
  let connected = false;
  let toldServer = false;
  let lastError: ChatgptStatus['lastError'];
  let lastStatus = '';

  const status = (): ChatgptStatus => ({
    signedIn: options.relay.signedIn(),
    localConsent: options.local().consentActive,
    serverConsent: server,
    ...(lastError ? { lastError } : {}),
  });
  const emit = () => {
    if (!options.onStatus) return;
    const next = status();
    const key = JSON.stringify(next);
    if (key === lastStatus) return;
    lastStatus = key;
    options.onStatus(next);
  };
  const record = (error: ChatgptTurnError) => {
    lastError = { code: error.code, message: error.message, at: new Date(now()).toISOString() };
    emit();
  };

  /** Tells Gemies once, per connection, that consent is off here. */
  const syncConsent = () => {
    const local = options.local();
    if (local.consentActive) {
      toldServer = false;
      return;
    }
    if (connected && !toldServer) {
      toldServer = true;
      options.send({ type: 'consent', active: false });
    }
  };

  const tick = () => {
    const local = options.local();
    if (!local.consentActive) {
      for (const [turnId, controller] of active) {
        revoked.add(turnId);
        controller.abort();
      }
    }
    syncConsent();
    emit();
  };
  const timer = setInterval(tick, options.consentPollMs ?? DEFAULT_CONSENT_POLL_MS);
  timer.unref();

  const refuse = (turnId: string, error: ChatgptTurnError) => {
    options.log(`chatgpt turn ${turnId.slice(0, 8)}: refused (${error.code})`);
    options.send({ type: 'error', turnId, message: error.message, code: error.code });
    record(error);
  };

  const run = async (frame: ChatgptTurnFrame, controller: AbortController): Promise<void> => {
    try {
      options.log(`chatgpt turn ${frame.turnId.slice(0, 8)}: started`);
      const text = await options.relay.run({
        ...(frame.instructions ? { instructions: frame.instructions } : {}),
        input: frame.input,
        signal: controller.signal,
        onDelta: (delta) => options.send({ type: 'delta', turnId: frame.turnId, text: delta }),
      });
      if (revoked.has(frame.turnId))
        throw new ChatgptTurnError('consent_inactive', REFUSALS.consent_inactive);
      if (controller.signal.aborted) return;
      if (text.trim() === '') {
        throw new ChatgptTurnError('upstream', 'ChatGPT returned no answer for this turn.');
      }
      options.send({ type: 'end', turnId: frame.turnId, text });
      options.log(`chatgpt turn ${frame.turnId.slice(0, 8)}: done`);
    } catch (err) {
      if (revoked.has(frame.turnId)) {
        refuse(frame.turnId, new ChatgptTurnError('consent_inactive', REFUSALS.consent_inactive));
        return;
      }
      if (controller.signal.aborted) return;
      const error =
        err instanceof ChatgptTurnError
          ? err
          : new ChatgptTurnError('upstream', 'ChatGPT could not answer this turn.');
      options.log(`chatgpt turn ${frame.turnId.slice(0, 8)}: failed (${error.code})`);
      options.send({
        type: 'error',
        turnId: frame.turnId,
        message: error.message,
        code: error.code,
      });
      record(error);
    } finally {
      active.delete(frame.turnId);
      revoked.delete(frame.turnId);
      emit();
    }
  };

  return {
    authenticated(consent) {
      connected = true;
      toldServer = false;
      // A link whose server does not mention consent is treated as off: nothing is served on a guess.
      server = consent?.active === true;
      syncConsent();
      emit();
    },
    connectionLost() {
      connected = false;
      server = null;
      for (const controller of active.values()) controller.abort();
      emit();
    },
    serverConsent(value) {
      server = value;
      emit();
    },
    turn(frame) {
      // Read from disk now, for this turn: a revocation made a moment ago already counts.
      const refusal = gateChatgptTurn({
        local: options.local(),
        serverConsent: server,
        signedIn: options.relay.signedIn(),
        frame,
      });
      if (refusal) return refuse(frame.turnId, refusal);
      if (active.size >= limit) {
        return refuse(
          frame.turnId,
          new ChatgptTurnError(
            'busy',
            'Two ChatGPT turns are already running on this computer. Try again in a moment.',
          ),
        );
      }
      const controller = new AbortController();
      active.set(frame.turnId, controller);
      void run(frame, controller);
    },
    cancel(turnId) {
      active.get(turnId)?.abort();
    },
    status,
    stop() {
      clearInterval(timer);
      for (const controller of active.values()) controller.abort();
    },
  };
}
