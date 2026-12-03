/**
 * The person's own ChatGPT, on their own computer, as an AI SDK model (ADR 0047).
 *
 * This is USER COMPUTE like `user-runtime-bridge.ts`, not a provider: no credential, no key, no
 * route table. The turn is built exactly as for a hosted model (prompt, memory, persistence,
 * title); only the hop that produces tokens goes down the person's daemon, which holds the ChatGPT
 * sign-in and calls OpenAI itself.
 *
 * Unlike a local runtime it HAS a fallback, because the person's computer being asleep is the
 * ordinary case. The rule is one line: before the first token, any failure is answered by the
 * Gemies model the turn would have used, with a one-line notice in the reply; after the first
 * token the turn fails (a typed error, never retried elsewhere), so a person is never answered
 * twice and never billed twice.
 *
 * What the daemon answered is not charged: `ComputerTurnState.answeredByComputer` tells the
 * handler to leave the reservation unsettled (its release point refunds it). A turn that fell back
 * is charged like any hosted turn.
 *
 * Text only: a prompt with a tool, an image or a document goes to Gemies' model, not to OpenAI.
 */
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider';
import type { ChatTurn } from '../../domain/external-agent.js';
import { log } from '../logger.js';
import { tokenUsageFromUnits } from './token-usage.js';

/** What happened to one turn, shared with the handler that settles its credits. */
export interface ComputerTurnState {
  /** The person's computer produced the answer. */
  answeredByComputer: boolean;
  /** Gemies' own model answered instead (so the turn is charged as usual). */
  fellBack: boolean;
}

export function newComputerTurnState(): ComputerTurnState {
  return { answeredByComputer: false, fellBack: false };
}

export type ComputerTurnRunner = (turn: {
  instructions?: string;
  input: readonly ChatTurn[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}) => Promise<string>;

export interface ChatgptComputerModelOptions {
  readonly state: ComputerTurnState;
  /** `null`: not connected (or consent off) when the turn began; Gemies answers with the notice. */
  readonly run: ComputerTurnRunner | null;
  /** The model the turn would have used without the computer. */
  readonly fallback: LanguageModelV3;
}

/** The one line a person reads when their computer could not answer. */
export const COMPUTER_FALLBACK_NOTICE =
  "_Your ChatGPT computer couldn't answer this one, so Gemies did._\n\n";

const NOTICE_BLOCK_ID = 'computer-notice';
const TEXT_BLOCK_ID = 'computer-text';

/** The prompt as text only; `null` when it carries anything the computer must not receive. */
export function textPromptOf(
  prompt: LanguageModelV3Prompt,
): { instructions?: string; input: ChatTurn[] } | null {
  const system: string[] = [];
  const input: ChatTurn[] = [];
  for (const message of prompt) {
    if (message.role === 'system') {
      system.push(message.content);
      continue;
    }
    if (message.role === 'tool') return null;
    const text: string[] = [];
    for (const part of message.content) {
      if (part.type !== 'text') {
        // Reasoning of an earlier step is dropped; anything else (file, tool call) is not text.
        if (part.type === 'reasoning') continue;
        return null;
      }
      text.push(part.text);
    }
    const content = text.join('');
    if (content !== '') input.push({ role: message.role, content });
  }
  if (input.length === 0 || input.at(-1)?.role !== 'user') return null;
  return { ...(system.length > 0 ? { instructions: system.join('\n\n') } : {}), input };
}

const noUsage = () => tokenUsageFromUnits(undefined);

function noticeParts(): LanguageModelV3StreamPart[] {
  return [
    { type: 'text-start', id: NOTICE_BLOCK_ID },
    { type: 'text-delta', id: NOTICE_BLOCK_ID, delta: COMPUTER_FALLBACK_NOTICE },
    { type: 'text-end', id: NOTICE_BLOCK_ID },
  ];
}

/** The fallback model's stream with the notice right after its `stream-start`. */
function withNotice(
  stream: ReadableStream<LanguageModelV3StreamPart>,
): ReadableStream<LanguageModelV3StreamPart> {
  let announced = false;
  return stream.pipeThrough(
    new TransformStream<LanguageModelV3StreamPart, LanguageModelV3StreamPart>({
      transform(part, controller) {
        controller.enqueue(part);
        if (!announced && part.type === 'stream-start') {
          announced = true;
          for (const notice of noticeParts()) controller.enqueue(notice);
        }
      },
      flush(controller) {
        if (!announced) for (const notice of noticeParts()) controller.enqueue(notice);
      },
    }),
  );
}

export function chatgptComputerModel(options: ChatgptComputerModelOptions): LanguageModelV3 {
  const { state, run, fallback } = options;

  const fallBack = async <T>(why: string, use: () => PromiseLike<T>): Promise<T> => {
    state.fellBack = true;
    log.v1.info({ why }, 'ChatGPT computer did not answer; Gemies answers instead');
    return await use();
  };

  return {
    specificationVersion: 'v3',
    provider: 'chatgpt-computer',
    modelId: fallback.modelId,
    supportedUrls: {},

    async doGenerate(call: LanguageModelV3CallOptions) {
      const prepared = textPromptOf(call.prompt);
      if (state.fellBack || run === null || prepared === null) {
        return prefixNotice(
          await fallBack(run === null ? 'unavailable' : 'not text only', () =>
            fallback.doGenerate(call),
          ),
        );
      }
      let text = '';
      try {
        const turn = {
          ...prepared,
          onDelta: (delta: string) => {
            text += delta;
          },
          ...(call.abortSignal ? { signal: call.abortSignal } : {}),
        };
        const response = await run(turn);
        const answer = response === '' ? text : response;
        if (answer.trim() === '') throw new Error('The computer returned no answer');
        state.answeredByComputer = true;
        return {
          content: [{ type: 'text', text: answer }] satisfies LanguageModelV3Content[],
          finishReason: { unified: 'stop', raw: undefined },
          usage: noUsage(),
          warnings: [],
        };
      } catch (error) {
        // `text` is empty unless a delta arrived: a doGenerate caller sees no partial output.
        if (text !== '' || call.abortSignal?.aborted) throw error;
        return prefixNotice(await fallBack(describe(error), () => fallback.doGenerate(call)));
      }
    },

    async doStream(call: LanguageModelV3CallOptions) {
      const prepared = textPromptOf(call.prompt);
      if (state.fellBack || run === null || prepared === null) {
        const result = await fallBack(
          run === null ? 'unavailable' : state.fellBack ? 'fell back' : 'not text only',
          () => fallback.doStream(call),
        );
        // The notice once per turn: later steps of the same turn continue silently.
        return { ...result, stream: noticeSent(state) ? result.stream : withNotice(result.stream) };
      }

      let controller!: ReadableStreamDefaultController<LanguageModelV3StreamPart>;
      const stream = new ReadableStream<LanguageModelV3StreamPart>({
        start(c) {
          controller = c;
        },
        cancel() {
          abort.abort();
        },
      });
      const abort = new AbortController();
      const signal = call.abortSignal
        ? AbortSignal.any([call.abortSignal, abort.signal])
        : abort.signal;

      let started = false;
      let settleFirst!: (outcome: 'output' | 'failed') => void;
      let failure: unknown;
      const first = new Promise<'output' | 'failed'>((resolve) => {
        settleFirst = resolve;
      });
      controller.enqueue({ type: 'stream-start', warnings: [] });

      void run({
        ...prepared,
        signal,
        onDelta: (delta) => {
          if (delta === '') return;
          if (!started) {
            started = true;
            controller.enqueue({ type: 'text-start', id: TEXT_BLOCK_ID });
            settleFirst('output');
          }
          controller.enqueue({ type: 'text-delta', id: TEXT_BLOCK_ID, delta });
        },
      })
        .then((response) => {
          if (!started) {
            // The daemon sent its answer whole, or sent nothing at all.
            if (response.trim() === '') {
              failure = new Error('The computer returned no answer');
              settleFirst('failed');
              return;
            }
            started = true;
            controller.enqueue({ type: 'text-start', id: TEXT_BLOCK_ID });
            controller.enqueue({ type: 'text-delta', id: TEXT_BLOCK_ID, delta: response });
            settleFirst('output');
          }
          controller.enqueue({ type: 'text-end', id: TEXT_BLOCK_ID });
          controller.enqueue({
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: noUsage(),
          });
          controller.close();
        })
        .catch((error: unknown) => {
          if (!started) {
            failure = error;
            settleFirst('failed');
            return;
          }
          // After the first token: a typed failure, never an answer from somewhere else.
          controller.enqueue({ type: 'error', error });
          controller.close();
        });

      if ((await first) === 'output') {
        state.answeredByComputer = true;
        return { stream };
      }
      abort.abort();
      if (call.abortSignal?.aborted) throw failure;
      const result = await fallBack(describe(failure), () => fallback.doStream(call));
      return { ...result, stream: noticeSent(state) ? result.stream : withNotice(result.stream) };
    },
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'failed';
}

/** The notice is written once per turn, by whichever call fell back first. */
const announced = new WeakSet<ComputerTurnState>();
function noticeSent(state: ComputerTurnState): boolean {
  if (announced.has(state)) return true;
  announced.add(state);
  return false;
}

function prefixNotice<T extends { content: LanguageModelV3Content[] }>(result: T): T {
  return {
    ...result,
    content: [{ type: 'text', text: COMPUTER_FALLBACK_NOTICE }, ...result.content],
  };
}
