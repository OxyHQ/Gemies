/**
 * Answers one turn with the person's own ChatGPT plan (Gemies ADR 0047): gets a valid token, picks
 * the model, streams the answer. A rejected token is renewed once and the call repeated once, only
 * when no text was forwarded yet; a model the plan no longer lists refreshes the list once. Every
 * failure is a `ChatgptTurnError`.
 */
import type { ChatTurn } from '../types.js';
import type { ChatgptAuthStore } from './auth-store.js';
import {
  type ApiFailure,
  ChatgptTurnError,
  classifyFailure,
  isAuthFailure,
  isModelNotFound,
  redact,
} from './errors.js';
import { listModels, streamResponse, buildResponsesBody, type ApiResult } from './responses.js';
import { TokenManager } from './token-manager.js';

/** The plan no longer lists the model that was asked for. */
class ModelNotFound extends Error {}

export const MODEL_LIST_TTL_MS = 60 * 60 * 1000;

export interface ChatgptTurnInput {
  readonly instructions?: string;
  readonly input: readonly ChatTurn[];
  readonly signal: AbortSignal;
  readonly onDelta: (text: string) => void;
}

/** What the daemon needs of the ChatGPT side. Tests replace it; nothing else calls OpenAI. */
export interface ChatgptRelay {
  signedIn(): boolean;
  /** Resolves with the full answer; rejects with a `ChatgptTurnError` (or an AbortError when cancelled). */
  run(turn: ChatgptTurnInput): Promise<string>;
}

export interface RelayOptions {
  readonly store: ChatgptAuthStore;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** The model the person chose (`--model`), read per turn. */
  readonly model?: () => string | undefined;
  readonly log?: (message: string) => void;
}

export function createChatgptRelay(options: RelayOptions): ChatgptRelay {
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const tokens = new TokenManager({
    store: options.store,
    fetch: fetchFn,
    now,
    ...(options.log ? { log: options.log } : {}),
  });
  let models: { readonly list: readonly string[]; readonly at: number } | undefined;

  const typed = (failure: ApiFailure): ChatgptTurnError =>
    classifyFailure(failure, tokens.secrets());

  /** One call to OpenAI; a refused token is renewed and the call repeated once if nothing was sent. */
  async function authed<T>(call: (token: string) => Promise<ApiResult<T>>): Promise<T> {
    const first = await tokens.accessToken();
    let result = await call(first);
    if (!result.ok && isAuthFailure(result.failure) && !result.failure.emitted) {
      const second = await tokens.accessToken({ rejected: first });
      result = await call(second);
    }
    if (!result.ok) {
      if (isModelNotFound(result.failure)) throw new ModelNotFound();
      throw typed(result.failure);
    }
    return result.value;
  }

  async function pickModel(signal: AbortSignal): Promise<string> {
    const chosen = options.model?.();
    if (chosen) return chosen;
    if (!models || now() - models.at > MODEL_LIST_TTL_MS) {
      const list = await authed((token) => listModels(fetchFn, token, signal));
      models = { list, at: now() };
    }
    const first = models.list[0];
    if (!first) {
      throw new ChatgptTurnError('upstream', 'Your ChatGPT plan lists no models for apps to use.');
    }
    return first;
  }

  return {
    signedIn: () => tokens.signedIn(),
    async run(turn) {
      let emitted = false;
      const onDelta = (text: string) => {
        emitted = true;
        turn.onDelta(text);
      };
      for (let attempt = 0; ; attempt++) {
        const model = await pickModel(turn.signal);
        const body = buildResponsesBody({
          model,
          ...(turn.instructions ? { instructions: turn.instructions } : {}),
          input: turn.input,
        });
        try {
          return await authed((token) =>
            streamResponse({
              fetch: fetchFn,
              accessToken: token,
              body,
              signal: turn.signal,
              onDelta,
            }),
          );
        } catch (err) {
          // A model the plan no longer offers: refresh the list once and try again, before any text.
          if (!(err instanceof ModelNotFound)) throw err;
          if (!emitted && attempt === 0) {
            models = undefined;
            continue;
          }
          throw new ChatgptTurnError(
            'upstream',
            `The model ${redact(model, tokens.secrets())} is not available on your ChatGPT plan.`,
          );
        }
      }
    },
  };
}
