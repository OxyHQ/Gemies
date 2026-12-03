/**
 * The command-side glue for the `chatgpt` kind (Gemies ADR 0047): pairing (sign in, consent, redeem),
 * `gemies consent`, what `disconnect` cleans up and what the daemon is started with. The pure parts
 * live in their own modules; this is the part that touches the person's terminal, browser and state.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import chalk from 'chalk';
import { NEW_CODE_HINT } from '../redeem.js';
import { pairedAgents, rememberAgent, stateDir, type PairedAgent } from '../state.js';
import { ChatgptAuthStore } from './auth-store.js';
import {
  askConsent,
  CONSENT_VERSION,
  consentActive,
  grantConsent,
  revokeConsent,
  type ConsentIo,
} from './consent.js';
import { signInWithChatgpt } from './login.js';
import { revokeRefreshToken } from './oauth.js';
import { createChatgptRelay } from './relay.js';
import type { ChatgptDaemonOptions } from './serving.js';

export const chatgptStore = (): ChatgptAuthStore => new ChatgptAuthStore(stateDir());

export const chatgptAgents = (apiBaseUrl: string): PairedAgent[] =>
  pairedAgents(apiBaseUrl).filter((agent) => agent.cli === 'chatgpt');

/** Opens a URL in the default browser, without a shell. Failure is silent: the URL is printed too. */
export function openBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}

/** The terminal as a consent prompt: nobody to ask unless a person is sitting at it. */
export function terminalIo(): ConsentIo {
  return {
    print: (line) => console.log(line),
    ask: async (question) => {
      if (!process.stdin.isTTY) return null;
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    },
  };
}

/** Trades the code for the link's credential, recording the person's consent on it. */
export async function redeemChatgpt(input: {
  apiBaseUrl: string;
  code: string;
  hostName: string;
  fetch?: typeof fetch;
}): Promise<(PairedAgent & { credential: string; ownerUserId: string }) | string> {
  const { apiBaseUrl, code, hostName } = input;
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(`${apiBaseUrl}/agents/external/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        cli: 'chatgpt',
        hostName,
        consent: { version: CONSENT_VERSION },
      }),
    });
  } catch (err: unknown) {
    return `Could not reach Gemies at ${apiBaseUrl}: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (response.status === 400) {
    return `That code is invalid, expired or already used, or this Gemies does not offer ChatGPT on your computer yet. ${NEW_CODE_HINT}`;
  }
  if (response.status === 404) {
    return 'This Gemies does not offer ChatGPT on your computer (it is switched off).';
  }
  if (response.status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (!response.ok) return `Gemies could not pair this machine (HTTP ${response.status}).`;
  const body = (await response.json()) as {
    agentId?: unknown;
    name?: unknown;
    credential?: unknown;
    ownerUserId?: unknown;
  };
  if (
    typeof body.agentId !== 'string' ||
    typeof body.name !== 'string' ||
    typeof body.credential !== 'string' ||
    typeof body.ownerUserId !== 'string'
  ) {
    return 'Gemies answered, but not with what this version of the CLI expects. Update `@gemies/cli` and try again.';
  }
  return {
    agentId: body.agentId,
    name: body.name,
    cli: 'chatgpt',
    apiBaseUrl,
    credential: body.credential,
    ownerUserId: body.ownerUserId,
  };
}

export type PairResult =
  | { readonly ok: true; readonly agent: PairedAgent }
  | { readonly ok: false; readonly message: string };

/**
 * `gemies connect [code] --cli chatgpt`: signs in with ChatGPT (skipped when already signed in),
 * asks for consent in plain words, and only then redeems the code. A "no" redeems nothing. Without
 * a code it signs an already paired agent in again or re-asks consent.
 */
export async function pairChatgpt(input: {
  apiBaseUrl: string;
  code?: string;
  hostName: string;
  model?: string;
  io?: ConsentIo;
  /** Replaced by tests: the sign-in, the store and the network. */
  deps?: {
    store?: ChatgptAuthStore;
    login?: typeof signInWithChatgpt;
    fetch?: typeof fetch;
  };
}): Promise<PairResult> {
  const io = input.io ?? terminalIo();
  const store = input.deps?.store ?? chatgptStore();
  const existing = chatgptAgents(input.apiBaseUrl)[0];
  if (input.code === undefined && !existing) {
    return { ok: false, message: `No ChatGPT connection is paired here yet. ${NEW_CODE_HINT}` };
  }

  let signedInNow = false;
  if (!store.signedIn()) {
    const login = await (input.deps?.login ?? signInWithChatgpt)({
      store,
      openBrowser,
      print: io.print,
    });
    if (!login.ok) return { ok: false, message: login.message };
    signedInNow = true;
    io.print(chalk.green(`Signed in with ChatGPT${login.email ? ` as ${login.email}` : ''}.`));
  }

  // A new pairing always asks; an agent already paired asks again only when its consent is not active.
  let consent = existing?.chatgpt?.consent;
  if (input.code !== undefined || !consentActive(consent)) {
    if (!(await askConsent(io))) {
      if (signedInNow) store.clearTokens();
      return { ok: false, message: 'Not connected: you did not say yes, so nothing was changed.' };
    }
    consent = grantConsent();
  }

  const model = input.model ?? existing?.chatgpt?.model;
  const chatgpt = { ...(consent ? { consent } : {}), ...(model ? { model } : {}) };
  if (input.code === undefined && existing) {
    const agent = { ...existing, chatgpt };
    rememberAgent(agent);
    return { ok: true, agent };
  }
  const redeemed = await redeemChatgpt({
    apiBaseUrl: input.apiBaseUrl,
    code: input.code as string,
    hostName: input.hostName,
    ...(input.deps?.fetch ? { fetch: input.deps.fetch } : {}),
  });
  if (typeof redeemed === 'string') return { ok: false, message: redeemed };
  const agent: PairedAgent = { ...redeemed, chatgpt };
  rememberAgent(agent);
  return { ok: true, agent };
}

/** What the daemon is given for a ChatGPT agent: the relay, and the local state re-read each time. */
export function chatgptDaemonOptions(
  agent: PairedAgent,
  apiBaseUrl: string,
  log: (message: string) => void,
): ChatgptDaemonOptions {
  const fresh = () => pairedAgents(apiBaseUrl).find((a) => a.agentId === agent.agentId);
  return {
    relay: createChatgptRelay({
      store: chatgptStore(),
      model: () => fresh()?.chatgpt?.model,
      log,
    }),
    local: () => {
      const current = fresh();
      return {
        consentActive: consentActive(current?.chatgpt?.consent),
        ...(current?.ownerUserId ? { ownerUserId: current.ownerUserId } : {}),
      };
    },
  };
}

/** `gemies consent [--grant|--revoke]`. */
export async function consentCommand(
  apiBaseUrl: string,
  options: { revoke?: boolean; grant?: boolean },
  io: ConsentIo = terminalIo(),
): Promise<number> {
  const agents = chatgptAgents(apiBaseUrl);
  if (agents.length === 0) {
    console.log('No ChatGPT connection is paired on this machine.');
    return 0;
  }
  if (options.revoke && options.grant) {
    console.error(chalk.red('--grant and --revoke contradict each other: pass one.'));
    return 1;
  }
  for (const agent of agents) {
    const consent = agent.chatgpt?.consent;
    if (options.revoke) {
      rememberAgent({ ...agent, chatgpt: { ...agent.chatgpt, consent: revokeConsent(consent) } });
    } else if (options.grant) {
      if (!(await askConsent(io))) {
        console.log('Nothing changed.');
        return 1;
      }
      rememberAgent({ ...agent, chatgpt: { ...agent.chatgpt, consent: grantConsent() } });
    }
  }
  if (options.revoke) {
    console.log(
      'Consent revoked on this computer. The running service notices within seconds, stops answering and tells Gemies.',
    );
  } else if (options.grant) {
    console.log(
      'Consent granted on this computer. Turn it on in Gemies Settings too: both have to be on.',
    );
  }
  for (const agent of chatgptAgents(apiBaseUrl)) {
    const consent = agent.chatgpt?.consent;
    const state = consentActive(consent)
      ? `on (accepted ${consent?.acceptedAt})`
      : consent?.revokedAt
        ? `off (revoked ${consent.revokedAt})`
        : consent
          ? 'off (the text changed; run `gemies consent --grant`)'
          : 'off (never accepted)';
    console.log(`${agent.name}: consent on this computer is ${state}.`);
  }
  console.log(
    chalk.gray(
      `Signed in with ChatGPT: ${chatgptStore().signedIn() ? 'yes' : 'no'}. Turn it off any time with \`gemies consent --revoke\` or in Gemies Settings.`,
    ),
  );
  return 0;
}

export const REVOKE_IN_CHATGPT_HINT =
  'To remove the app on the ChatGPT side too: ChatGPT → Settings → Apps (connected apps) → Gemies → Disconnect.';

/**
 * `disconnect`: signs this computer out of ChatGPT. The refresh token is revoked at OpenAI when it
 * can be, the token file is deleted either way, and the person is told how to finish in ChatGPT.
 */
export async function signOutChatgpt(print: (line: string) => void = console.log): Promise<void> {
  const store = chatgptStore();
  const tokens = store.tokens();
  if (!tokens) return;
  const confirmed = await revokeRefreshToken(fetch, {
    clientId: tokens.clientId,
    refreshToken: tokens.refreshToken,
  }).catch(() => false);
  store.clearTokens();
  print(
    confirmed
      ? 'Signed out of ChatGPT on this computer, and OpenAI confirmed the sign-in was revoked.'
      : 'Signed out of ChatGPT on this computer. OpenAI did not confirm the revocation.',
  );
  print(REVOKE_IN_CHATGPT_HINT);
}
