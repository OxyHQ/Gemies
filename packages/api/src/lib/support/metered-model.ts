/**
 * The model a support turn runs on: the engine's own, with two bounds the engine has no reason to
 * know about, on every request the turn makes (the topic check, each step of the tool loop, a
 * synthesis pass).
 *
 * - **Spend.** Each request's tokens are reported when it ends, however it ends. An answer the person
 *   stopped reading reports no usage of its own, so what was sent and received is estimated: otherwise
 *   starting answers and dropping them would cost the tenant's budget nothing.
 * - **Words.** The text of the whole turn stops at a number of characters, whatever the model meters.
 *
 * The model's reasoning is dropped: it talks about its instructions, and a support chat never showed it.
 */
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider';
import { wrapLanguageModel } from 'ai';

/** About four characters a token: only for a request that ended without saying what it used. */
const CHARS_PER_TOKEN = 4;

const estimate = (options: LanguageModelV3CallOptions, written: number): number =>
  Math.ceil(
    (JSON.stringify(options.prompt).length + JSON.stringify(options.tools ?? []).length + written) /
      CHARS_PER_TOKEN,
  );

export interface TurnMeter {
  /** Wraps a model so that its requests count against this turn. */
  wrap(model: LanguageModelV3): LanguageModelV3;
}

export function createTurnMeter(input: {
  /** The most text the turn's answer may hold, over all its requests. */
  maxChars: number;
  onTokens: (tokens: number) => void;
}): TurnMeter {
  let written = 0;
  const take = (text: string): string => {
    const room = input.maxChars - written;
    const kept = room <= 0 ? '' : text.length > room ? text.slice(0, room) : text;
    written += kept.length;
    return kept;
  };
  return {
    wrap: (model) =>
      wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: 'v3',
          wrapGenerate: async ({ doGenerate, params }) => {
            const result = await doGenerate();
            const total =
              (result.usage.inputTokens.total ?? 0) + (result.usage.outputTokens.total ?? 0);
            input.onTokens(total > 0 ? total : estimate(params, 0));
            return {
              ...result,
              content: result.content
                .filter((part) => part.type !== 'reasoning')
                .map((part) => (part.type === 'text' ? { ...part, text: take(part.text) } : part)),
            };
          },
          wrapStream: async ({ doStream, params }) => {
            const result = await doStream();
            let received = 0;
            let reported = false;
            const report = (tokens: number): void => {
              if (reported) return;
              reported = true;
              input.onTokens(tokens);
            };
            const reader = result.stream.getReader();
            const stream = new ReadableStream<LanguageModelV3StreamPart>({
              async pull(controller) {
                try {
                  for (;;) {
                    const { done, value } = await reader.read();
                    if (done) {
                      report(estimate(params, received));
                      controller.close();
                      return;
                    }
                    if (value.type === 'reasoning-delta') received += value.delta.length;
                    if (value.type.startsWith('reasoning-')) continue;
                    if (value.type === 'text-delta') {
                      received += value.delta.length;
                      const delta = take(value.delta);
                      if (delta === '') continue;
                      controller.enqueue({ ...value, delta });
                      return;
                    }
                    if (value.type === 'finish') {
                      const total =
                        (value.usage.inputTokens.total ?? 0) +
                        (value.usage.outputTokens.total ?? 0);
                      report(total > 0 ? total : estimate(params, received));
                    }
                    controller.enqueue(value);
                    return;
                  }
                } catch (error) {
                  report(estimate(params, received));
                  controller.error(error);
                }
              },
              async cancel(reason) {
                report(estimate(params, received));
                await reader.cancel(reason);
              },
            });
            return { ...result, stream };
          },
        },
      }),
  };
}
