/**
 * The text of `gemies status`, built from what is known (the service manager, the status file, the
 * paired agents) so it can be tested without any of them.
 */
import { accessLines, reconnectHint } from './pairing.js';
import { ENABLE_LINGER_COMMAND, formatServiceProblem, type ServiceProblem } from './service.js';
import { describeError, serviceLine, type LiveStatus } from './status-file.js';
import { egressAllowed } from './egress/consent.js';
import type { EgressStatus } from './egress/serving.js';
import type { ChatgptStatus } from './chatgpt/serving.js';
import type { PairedAgent } from './state.js';

export interface StatusInput {
  /** The manager's own line: installed or not, where, what it says. */
  readonly manager: string;
  readonly live: LiveStatus;
  readonly agents: readonly PairedAgent[];
  /**
   * What keeps the service from running reliably, as the manager found it just now. Null or omitted
   * where the manager cannot tell (anything but Linux user systemd and an installed service).
   */
  readonly problems?: readonly ServiceProblem[] | null;
  /** Whether lingering was checked (Linux user systemd), so "runs after reboot" is worth saying. */
  readonly lingerChecked?: boolean;
  readonly now?: number;
}

const hasCredential = (agent: PairedAgent) =>
  typeof agent.credential === 'string' && agent.credential !== '';

/** A ChatGPT agent's own lines: signed in, consent on this computer and in Gemies, the last failure. */
export function chatgptLines(chatgpt: ChatgptStatus, now: number): string[] {
  const lines = [
    `  ChatGPT: ${chatgpt.signedIn ? 'signed in' : 'signed out — run `gemies connect --cli chatgpt`'}`,
    `  Consent: ${chatgpt.localConsent ? 'on' : 'off'} on this computer, ${
      chatgpt.serverConsent === null ? 'not known yet' : chatgpt.serverConsent ? 'on' : 'off'
    } in Gemies`,
  ];
  if (chatgpt.lastError) {
    lines.push(
      `  Last ChatGPT error: ${describeError({ message: chatgpt.lastError.message, at: chatgpt.lastError.at }, now)}`,
    );
  }
  return lines;
}

/** Browser routing for a connection: this computer's own say, and Gemies' switch as last heard. */
export function egressLine(agent: PairedAgent, egress: EgressStatus | undefined): string {
  if (!egressAllowed(agent.egress)) {
    return 'Browser traffic: not routed through this computer (`gemies egress on` to allow it)';
  }
  const inGemies =
    egress?.onInGemies === undefined || egress.onInGemies === null
      ? 'not known yet'
      : egress.onInGemies
        ? 'on'
        : 'off';
  return `Browser traffic: allowed on this computer, ${inGemies} in Gemies Settings`;
}

export function statusLines(input: StatusInput): string[] {
  const now = input.now ?? Date.now();
  const lines = [input.manager, serviceLine(input.live, now)];

  const problems = input.problems ?? [];
  if (input.lingerChecked) {
    // Lingering decides whether it runs after a reboot: on is yes; off, or not knowable, is no.
    const off = problems.includes('linger-disabled') || problems.includes('linger-unavailable');
    lines.push(
      off
        ? `Runs after reboot: no — it only runs while you are logged in. To change that, run once: ${ENABLE_LINGER_COMMAND}`
        : 'Runs after reboot: yes (lingering is on).',
    );
  }
  for (const problem of problems) lines.push(`  [${problem}] ${formatServiceProblem(problem)}`);

  if (input.agents.length === 0) lines.push('No agent is paired on this machine.');
  for (const agent of input.agents) {
    lines.push('', agent.name);
    if (!hasCredential(agent)) {
      lines.push(`  Needs reconnecting: ${reconnectHint(agent)}`);
      continue;
    }
    const reported = input.live.status?.agents[agent.agentId];
    lines.push(`  Connection: ${reported?.online ? 'online' : 'offline'}`);
    if (reported?.gone) {
      lines.push(
        reported.gone === 'revoked'
          ? '  It was removed in Gemies.'
          : '  It was reconnected with a newer code; this connection stopped.',
      );
    } else if (!reported?.online && reported?.lastError) {
      lines.push(`  Last error: ${describeError(reported.lastError, now)}`);
    }
    if (reported?.chatgpt) lines.push(...chatgptLines(reported.chatgpt, now));
    if (agent.cli !== 'chatgpt') lines.push(`  ${egressLine(agent, reported?.egress)}`);
    for (const line of accessLines(agent)) lines.push(`  ${line}`);
  }
  return lines;
}
