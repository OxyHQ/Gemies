export interface TurnToolRun {
  readonly name: string;
  readonly effect: boolean;
  readonly state: 'reserved' | 'claimed' | 'returned' | 'uncertain';
  readonly result?: unknown;
}

export type TurnToolRuns = Record<string, TurnToolRun>;

export function effectWasAttempted(call: TurnToolRun): boolean {
  return call.effect && call.state !== 'reserved';
}

function resultStatus(result: unknown): 'completed' | 'returned' | 'error' | 'unknown' {
  if (typeof result === 'object' && result !== null) {
    if ('status' in result && result.status === 'unknown') return 'unknown';
    if (
      ('error' in result && result.error != null) ||
      ('success' in result && result.success === false) ||
      ('ok' in result && result.ok === false)
    ) {
      return 'error';
    }
    if (
      ('status' in result && result.status === 'succeeded') ||
      ('success' in result && result.success === true) ||
      ('ok' in result && result.ok === true)
    ) {
      return 'completed';
    }
  }
  return 'returned';
}

export function turnToolFailed(call: TurnToolRun): boolean {
  const status = resultStatus(call.result);
  return call.state !== 'returned' || status === 'error' || status === 'unknown';
}

const summaries = {
  completed: 'Completed.',
  returned: 'The tool returned a result.',
  error: 'The tool reported an error.',
  unknown: 'Attempt recorded; outcome unconfirmed.',
};

export function turnActionReceipt(calls: readonly TurnToolRun[], failed = false): string {
  const heading = failed ? 'I couldn’t finish the reply. Actions attempted:' : 'Action receipt:';
  const lines = calls.filter(effectWasAttempted).map((call) => {
    const status = call.state === 'returned' ? resultStatus(call.result) : 'unknown';
    return `- ${call.name}: ${summaries[status]}`;
  });
  return [heading, ...lines].join('\n');
}
