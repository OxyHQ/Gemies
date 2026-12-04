/**
 * The command-side glue for browser routing (Gemies ADR 0053): pairing a computer only for it,
 * `gemies egress on|off|status`, and what the daemon is started with. The part that touches the
 * person's terminal and state; the rest of this folder is testable without either.
 */
import chalk from 'chalk';
import type { ConsentIo } from '../chatgpt/consent.js';
import { terminalIo } from '../chatgpt/setup.js';
import { NEW_CODE_HINT } from '../redeem.js';
import { egressUsageStore, type PairedAgent, pairedAgents, rememberAgent } from '../state.js';
import { askEgressConsent, egressAllowed, grantEgress } from './consent.js';
import { createEgressLimits, type EgressLimits, MAX_BYTES_PER_DAY } from './limits.js';
import { publicAddresses } from './public-address.js';
import type { EgressDaemonOptions } from './serving.js';

/** The connections that can carry a browser: every one with its own credential, but ChatGPT. */
export const routableAgents = (apiBaseUrl: string): PairedAgent[] =>
  pairedAgents(apiBaseUrl).filter((agent) => agent.cli !== 'chatgpt' && Boolean(agent.credential));

/** What the daemon is given for a connection: the local say, re-read from disk each time. */
export function egressDaemonOptions(
  agentId: string,
  apiBaseUrl: string,
  limits: EgressLimits,
): EgressDaemonOptions {
  return {
    limits,
    publicAddresses: () => publicAddresses(apiBaseUrl),
    local: () => {
      const consent = pairedAgents(apiBaseUrl).find((agent) => agent.agentId === agentId)?.egress;
      return {
        allowed: egressAllowed(consent),
        ...(consent?.revokedAt ? { revokedAt: consent.revokedAt } : {}),
      };
    },
  };
}

export type PairNetworkResult =
  | { readonly ok: true; readonly agent: PairedAgent }
  | { readonly ok: false; readonly message: string };

async function redeemNetwork(input: {
  apiBaseUrl: string;
  code: string;
  hostName: string;
  fetch?: typeof fetch;
}): Promise<PairedAgent | string> {
  const { apiBaseUrl, code, hostName } = input;
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(`${apiBaseUrl}/agents/external/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, cli: 'network', hostName }),
    });
  } catch (err: unknown) {
    return `Could not reach Gemies at ${apiBaseUrl}: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (response.status === 400) {
    return `That code is invalid, expired or already used. ${NEW_CODE_HINT}`;
  }
  if (response.status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (!response.ok) return `Gemies could not pair this machine (HTTP ${response.status}).`;
  const body = (await response.json()) as Record<string, unknown>;
  if (
    typeof body.agentId !== 'string' ||
    typeof body.name !== 'string' ||
    typeof body.credential !== 'string'
  ) {
    return 'Gemies answered, but not with what this version of the CLI expects. Update `@gemies/cli` and try again.';
  }
  return {
    agentId: body.agentId,
    name: body.name,
    cli: 'network',
    apiBaseUrl,
    credential: body.credential,
    ...(typeof body.ownerUserId === 'string' ? { ownerUserId: body.ownerUserId } : {}),
  };
}

/**
 * `gemies connect <code> --cli network`: asks in plain words, and only then redeems the code, so a
 * "no" pairs nothing. Without a code, asks again for the computer already paired.
 */
export async function pairNetwork(input: {
  apiBaseUrl: string;
  code?: string;
  hostName: string;
  io?: ConsentIo;
  fetch?: typeof fetch;
}): Promise<PairNetworkResult> {
  const existing = pairedAgents(input.apiBaseUrl).find((agent) => agent.cli === 'network');
  if (input.code === undefined && !existing) {
    return { ok: false, message: `No network connection is paired here yet. ${NEW_CODE_HINT}` };
  }
  if (input.code === undefined && existing && egressAllowed(existing.egress)) {
    return { ok: true, agent: existing };
  }
  if (!(await askEgressConsent(input.io ?? terminalIo()))) {
    return { ok: false, message: 'Not connected: you did not say yes, so nothing was changed.' };
  }
  let agent: PairedAgent;
  if (input.code === undefined) {
    agent = { ...(existing as PairedAgent), egress: grantEgress() };
  } else {
    const redeemed = await redeemNetwork({
      apiBaseUrl: input.apiBaseUrl,
      code: input.code,
      hostName: input.hostName,
      ...(input.fetch ? { fetch: input.fetch } : {}),
    });
    if (typeof redeemed === 'string') return { ok: false, message: redeemed };
    agent = { ...redeemed, egress: grantEgress() };
  }
  rememberAgent(agent);
  return { ok: true, agent };
}

/** `gemies egress [on|off|status]`. */
export async function egressCommand(
  apiBaseUrl: string,
  action: string | undefined,
  io: ConsentIo = terminalIo(),
): Promise<number> {
  const verb = action ?? 'status';
  if (verb !== 'on' && verb !== 'off' && verb !== 'status') {
    console.error(
      chalk.red('Use `gemies egress on`, `gemies egress off` or `gemies egress status`.'),
    );
    return 1;
  }
  const agents = routableAgents(apiBaseUrl);
  if (agents.length === 0) {
    console.log(
      'This computer is not paired. Create a code in Gemies (Settings → Connect external Gemie → Route traffic through this computer).',
    );
    return verb === 'off' ? 0 : 1;
  }
  if (verb === 'on') {
    if (!(await askEgressConsent(io))) {
      console.log('Nothing changed.');
      return 1;
    }
    const consent = grantEgress();
    for (const agent of agents) rememberAgent({ ...agent, egress: consent });
    console.log(
      'Allowed on this computer. Switch it on in Gemies Settings too: both have to be on.',
    );
  } else if (verb === 'off') {
    const revokedAt = new Date().toISOString();
    for (const agent of agents) {
      if (agent.egress && !agent.egress.revokedAt) {
        rememberAgent({ ...agent, egress: { ...agent.egress, revokedAt } });
      }
    }
    console.log(
      'Off on this computer. A running service cuts every routed connection within a second and tells Gemies.',
    );
  }
  for (const agent of routableAgents(apiBaseUrl)) {
    const state = egressAllowed(agent.egress)
      ? `allowed (accepted ${agent.egress?.acceptedAt})`
      : agent.egress?.revokedAt
        ? `off (switched off ${agent.egress.revokedAt})`
        : agent.egress
          ? 'off (the text changed; run `gemies egress on`)'
          : 'off';
    console.log(`${agent.name}: browser traffic through this computer is ${state}.`);
  }
  const used = createEgressLimits({ store: egressUsageStore() }).usedToday();
  console.log(
    chalk.gray(
      `Routed today: ${(used / 1024 / 1024).toFixed(1)} MB of at most ${MAX_BYTES_PER_DAY / 1024 / 1024} MB.`,
    ),
  );
  return 0;
}
