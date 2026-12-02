import { createHash } from 'node:crypto';
import { canonicalCapabilityJson } from '@oxy.so/contracts';
import type { ToolSet } from 'ai';
import type { TurnToolRun, TurnToolRuns } from '../../domain/turn-tool-journal.js';
import { inheritToolEffects, toolEffectOf } from '../agent/tool-effects.js';
import { LOAD_TOOLS_TOOL } from '../tool-budget.js';

export interface TurnToolJournal {
  read(): Promise<TurnToolRuns>;
  reserve(fingerprint: string, call: TurnToolRun): Promise<TurnToolRun>;
  begin(fingerprint: string): Promise<boolean>;
  finish(fingerprint: string, outcome: Pick<TurnToolRun, 'state' | 'result'>): Promise<void>;
}

interface ToolCall {
  readonly name: string;
  readonly identity?: string;
  readonly args: unknown;
  readonly effect: boolean;
}

export interface TurnToolExecution {
  readonly turnId: string;
  run<T>(
    call: ToolCall,
    execute: (operationId: string) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  settle(): Promise<TurnToolRun[]>;
}

export function toolArgumentFingerprint(identity: string, args: unknown): string {
  return createHash('sha256')
    .update(canonicalCapabilityJson([identity, args ?? null]))
    .digest('hex');
}

/** Identical calls share one operation within a turn, independent of the model's call ID. */
export function createTurnToolExecution(
  turnId: string,
  journal: TurnToolJournal,
  prior: TurnToolRuns,
): TurnToolExecution {
  const hasPriorDispatch = Object.values(prior).some(
    (call) => call.effect && call.state !== 'reserved',
  );
  const running = new Map<string, Promise<unknown>>();
  let accepting = true;
  return {
    turnId,
    async run<T>(
      call: ToolCall,
      execute: (operationId: string) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      if (!accepting) throw new Error('Turn has ended');
      const fingerprint = toolArgumentFingerprint(call.identity ?? call.name, call.args);
      const pending = running.get(fingerprint);
      if (pending) return (await pending) as T;
      const invocation = (async () => {
        signal?.throwIfAborted();
        const previous = prior[fingerprint];
        if (hasPriorDispatch && call.effect && !previous)
          throw new Error('A recovered turn cannot start additional actions');
        const stored =
          previous ??
          (await journal.reserve(fingerprint, {
            name: call.name,
            effect: call.effect,
            state: 'reserved',
          }));
        if (stored.state === 'returned') return stored.result as T;
        signal?.throwIfAborted();
        if (stored.state !== 'reserved' || !(await journal.begin(fingerprint))) {
          throw new Error('The previous tool attempt could not be confirmed');
        }
        let value: T;
        try {
          signal?.throwIfAborted();
          value = await execute(
            createHash('sha256').update(turnId).update(fingerprint).digest('hex'),
          );
          value = (JSON.parse(JSON.stringify({ value })) as { value: T }).value;
        } catch (error) {
          await journal.finish(fingerprint, { state: 'uncertain' });
          throw error;
        }
        await journal.finish(fingerprint, { state: 'returned', result: value });
        return value;
      })();
      running.set(fingerprint, invocation);
      return invocation;
    },
    async settle() {
      accepting = false;
      await Promise.allSettled(running.values());
      return Object.values(await journal.read()).filter(({ effect }) => effect);
    },
  };
}

/** The tool-budget loader only changes this inference attempt's in-memory routing. */
export function journalTurnTools(
  tools: ToolSet,
  execution: TurnToolExecution,
  nameOf: (name: string) => string,
  agentId: string,
): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const execute = tool.execute;
      if (!execute || name === LOAD_TOOLS_TOOL) return [name, tool];
      return [
        name,
        inheritToolEffects(tool, {
          ...tool,
          execute: (args, options) =>
            execution.run(
              {
                name: nameOf(name),
                identity: `${agentId}:${name}`,
                args,
                effect: toolEffectOf(tool)?.effect !== 'read',
              },
              (operationId) =>
                Promise.resolve(execute(args, { ...options, toolCallId: operationId })),
              options.abortSignal,
            ),
        } satisfies ToolSet[string]),
      ];
    }),
  );
}
