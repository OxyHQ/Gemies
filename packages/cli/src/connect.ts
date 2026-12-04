/**
 * `gemies connect` — serve a coding-agent CLI to Gemies as one of the person's gemies (Gemies ADR 0030,
 * ADR 0038, ADR 0039).
 *
 *   gemies connect AB12-CD34-EF56-GH78 --cli codex     pair this machine and keep it connected
 *   gemies connect                                     reinstall the service for what is paired here
 *   gemies status                                      the service, the agents, the last log lines
 *   gemies logs [--follow] [-n <lines>]                the daemon's own log
 *   gemies disconnect [--forget]                       stop and remove the service
 *
 * No sign-in of any kind. The pairing code, minted in Gemies by the signed-in person, is the whole
 * authorisation: redeeming it returns a credential for that one agent, kept on this machine (0600).
 *
 * Then it installs the daemon as a per-user service (`external/service.ts`) and returns once the
 * service's status file (`external/status-file.ts`) reports the agent connected. From there the agent is autonomous: the service starts at
 * login, restarts on failure and outlives the session that ran this, so nobody has to reconnect it.
 *
 * Outbound only: the daemon dials Gemies over WebSocket and drives the installed CLI under the
 * person's own login to it. Nothing listens on this machine.
 */
import { existsSync, realpathSync, statSync } from 'node:fs';
import { hostname, homedir, userInfo } from 'node:os';
import { resolve } from 'node:path';
import chalk from 'chalk';
import { config, DEFAULT_API_BASE_URL } from './utils/config.js';
import { startDaemon, type Daemon } from './external/daemon.js';
import {
  claimDaemonSlot,
  daemonHome,
  daemonLogger,
  releaseDaemonSlot,
  stableEntry,
} from './external/daemon-home.js';
import { gemieToolsUrl } from './external/gemie-tools.js';
import { DEFAULT_LOG_LINES, followFile, sizeOf, tailLines } from './external/logs.js';
import {
  accessLines,
  changesAccess,
  conflictingFlags,
  pairedRecord,
  reconnectHint,
} from './external/pairing.js';
import { runProcess } from './external/process.js';
import {
  NEW_CODE_HINT,
  redeemCode,
  redeemMachine,
  type ConnectableAgent,
} from './external/redeem.js';
import { runtimeFor } from './external/registry.js';
import { expandHome } from './external/roots.js';
import {
  probeLinger,
  serviceManagerFor,
  type RunCommand,
  type ServiceManager,
} from './external/service.js';
import { statusLines } from './external/status-report.js';
import {
  allowedRoots,
  allowRoot,
  disallowRoot,
  egressUsageStore,
  forgetAgent,
  forgetAllAgents,
  pairedAgents,
  rememberAgent,
  sessionStore,
  type PairedAgent,
} from './external/state.js';
import {
  createStatusReporter,
  describeError,
  liveStatus,
  waitForOnline,
} from './external/status-file.js';
import {
  chatgptAgents,
  chatgptDaemonOptions,
  consentCommand,
  pairChatgpt,
  signOutChatgpt,
} from './external/chatgpt/setup.js';
import { createEgressLimits } from './external/egress/limits.js';
import { egressCommand, egressDaemonOptions, pairNetwork } from './external/egress/setup.js';
import { CODING_CLIS, EXTERNAL_CLIS, isExternalCli, type ExternalCli } from './external/types.js';

export interface ConnectOptions {
  cli?: string;
  agent?: string;
  cwd?: string;
  /** `--model`: the ChatGPT model to use with `--cli chatgpt` (default: the first its plan lists). */
  model?: string;
  /** `--write`: let a coding CLI edit files in its folder. Without it a new pairing is read-only. */
  write?: boolean;
  /** Commander turns `--read-only` into `readOnly`: kept for scripts, the default now. */
  readOnly?: boolean;
  /** Commander turns `--no-service` into `service: false`: pair only, and run `serve` yourself. */
  service?: boolean;
}

/** How long `connect` waits for the service to report the agent connected. */
const CONNECT_WAIT_MS = 45_000;

/** A command run without a shell; a missing binary or a signal is a failure, not a throw. */
const run: RunCommand = async (command, args) => {
  const result = await runProcess({
    command,
    args,
    cwd: homedir(),
    signal: new AbortController().signal,
  }).catch((err: unknown) => ({ code: 127, stdout: '', stderr: String(err) }));
  return { ...result, code: result.code ?? 1 };
};

async function installed(cli: ExternalCli): Promise<boolean> {
  return (await run(cli, ['--version'])).code === 0;
}

/**
 * The CLIs a pairing covers: the one asked for with `--cli`, or every supported CLI this computer has
 * (Gemies ADR 0043: a computer is paired once and serves a gemie per CLI). Null, after saying why,
 * when there is none.
 */
async function chooseClis(requested: string | undefined): Promise<ExternalCli[] | null> {
  if (requested !== undefined) {
    if (!isExternalCli(requested)) {
      console.error(chalk.red(`--cli must be one of: ${EXTERNAL_CLIS.join(', ')}`));
      return null;
    }
    if (!(await installed(requested))) {
      console.error(chalk.red(`\`${requested}\` is not installed or not on the PATH.`));
      return null;
    }
    return [requested];
  }
  const found: ExternalCli[] = [];
  // ChatGPT is never found by scanning: it has no binary, and signing in is something to ask for.
  for (const cli of CODING_CLIS) if (await installed(cli)) found.push(cli);
  if (found.length === 0) {
    console.error(chalk.red(`No supported CLI found (${CODING_CLIS.join(', ')}).`));
    return null;
  }
  return found;
}

const connectable = (agent: PairedAgent): agent is ConnectableAgent =>
  typeof agent.credential === 'string' && agent.credential !== '';

const apiBase = () => config.get('apiBaseUrl') || DEFAULT_API_BASE_URL;

async function manager(): Promise<ServiceManager> {
  const home = daemonHome();
  return serviceManagerFor({
    platform: process.platform,
    run,
    env: process.env,
    dataDir: home.dataDir,
    pidFile: home.pidFile,
    errorLog: home.errorLog,
  });
}

/** What the service keeps of this shell's environment (`ServiceSpec.env`). */
function serviceEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const kept: Record<string, string> = { PATH: env.PATH ?? '' };
  for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME'] as const) {
    const value = env[key];
    if (value) kept[key] = value;
  }
  return kept;
}

/** An agent and, for a coding CLI, the folder it works in and what it may do there. */
function describeAgent(agent: PairedAgent): string[] {
  return [agent.name, ...accessLines(agent).map((line) => `  ${line}`)];
}

export async function connect(
  code: string | undefined,
  options: ConnectOptions,
  version: string,
): Promise<void> {
  const apiBaseUrl = apiBase();
  const cwd = resolve(options.cwd ?? process.cwd());
  if (conflictingFlags(options)) {
    console.error(chalk.red('--write and --read-only contradict each other: pass one.'));
    process.exit(1);
  }

  if (options.cli === 'network') {
    // Neither a coding CLI nor a gemie: a computer that only carries its owner's gemies' browser.
    const paired = await pairNetwork({
      apiBaseUrl,
      ...(code !== undefined ? { code } : {}),
      hostName: hostname().slice(0, 80) || 'this computer',
    });
    if (!paired.ok) {
      console.error(chalk.red(paired.message));
      process.exit(1);
    }
    console.log(chalk.green(`Paired: ${paired.agent.name}`));
    console.log(
      'Now switch it on in Gemies: Settings → Connect external Gemie → Route traffic through this computer.',
    );
  } else if (options.cli === 'chatgpt') {
    // Not a coding CLI: no binary, no folder. It signs in with ChatGPT and asks consent instead.
    const paired = await pairChatgpt({
      apiBaseUrl,
      ...(code !== undefined ? { code } : {}),
      hostName: hostname().slice(0, 80) || 'this computer',
      ...(options.model ? { model: options.model } : {}),
    });
    if (!paired.ok) {
      console.error(chalk.red(paired.message));
      process.exit(1);
    }
    console.log(chalk.green(`Paired: ${paired.agent.name}`));
  } else if (code !== undefined) {
    const clis = await chooseClis(options.cli);
    if (clis === null) process.exit(1);
    const hostName = hostname().slice(0, 80) || 'this computer';
    // One CLI goes through the request every Gemies version understands; several pair the computer.
    const redeemed =
      clis.length === 1
        ? await redeemCode({ apiBaseUrl, code, cli: clis[0], hostName })
        : await redeemMachine({ apiBaseUrl, code, clis, hostName });
    if (typeof redeemed === 'string') {
      console.error(chalk.red(redeemed));
      process.exit(1);
    }
    const already = pairedAgents(apiBaseUrl);
    for (const agent of Array.isArray(redeemed) ? redeemed : [redeemed]) {
      // A new pairing is read-only unless `--write`; an agent reconnected here keeps what it had.
      const existing = already.find((a) => a.agentId === agent.agentId);
      const record = pairedRecord({ agent, existing, flags: options, cwd });
      rememberAgent(record);
      console.log(chalk.green(`Paired: ${agent.name}`));
    }
  } else if (options.cwd !== undefined || changesAccess(options)) {
    // Without a code, the options move the agents already paired here, and only what was asked.
    for (const agent of pairedAgents(apiBaseUrl)) {
      if (options.agent === undefined || agent.agentId === options.agent) {
        rememberAgent(
          pairedRecord({
            agent,
            existing: agent,
            flags: options,
            ...(options.cwd !== undefined ? { cwd } : {}),
          }),
        );
      }
    }
  }

  const agents = pairedAgents(apiBaseUrl);
  // Paired by Codea 3.x, with the person's Oxy session: Gemies issues it a credential once it is
  // reconnected with a code made for it.
  for (const agent of agents.filter((a) => !connectable(a))) {
    console.error(chalk.yellow(reconnectHint(agent)));
  }
  const serving = agents.filter(connectable);
  if (serving.length === 0) {
    if (agents.length === 0) {
      console.error(chalk.red(`This machine is not paired with any agent. ${NEW_CODE_HINT}`));
    }
    process.exit(1);
  }

  if (options.service === false) {
    for (const agent of serving) {
      for (const line of describeAgent(agent)) console.log(chalk.gray(line));
    }
    console.log(
      'No background service was installed. Run `gemies serve` to connect for as long as it runs.',
    );
    return;
  }

  const home = daemonHome();
  const service = await manager();
  // A status file older than this is the previous daemon's, never this one's.
  const installStartedAt = Date.now();
  let notes: string[];
  try {
    const script = await stableEntry({
      script: process.argv[1] ?? '',
      version,
      runtimeDir: home.runtimeDir,
      run,
    });
    notes = await service.install({
      node: process.execPath,
      script,
      env: serviceEnv(process.env),
      errorLog: home.errorLog,
      home: homedir(),
    });
  } catch (err: unknown) {
    console.error(chalk.red(`Could not install the background service: ${(err as Error).message}`));
    process.exit(1);
  }

  const { what, where } = service.describe();
  console.log(
    chalk.gray(`Installed ${what} — ${where}. It starts at login and restarts if it fails.`),
  );
  for (const note of notes) console.log(chalk.gray(note));
  for (const agent of serving) {
    for (const line of describeAgent(agent)) console.log(chalk.gray(line));
  }
  console.log(
    chalk.gray(
      'Check it with `gemies status`, read its log with `gemies logs`, remove it with `gemies disconnect`.',
    ),
  );

  const waited = await waitForOnline({
    path: home.statusFile,
    agentIds: serving.map((agent) => agent.agentId),
    since: installStartedAt,
    timeoutMs: CONNECT_WAIT_MS,
  });
  const nameOf = (agentId: string) => serving.find((a) => a.agentId === agentId)?.name ?? agentId;
  for (const agentId of waited.online) console.log(chalk.green(`Connected: ${nameOf(agentId)}`));
  if (waited.missing.length > 0) {
    const now = Date.now();
    const why = waited.missing.map(({ agentId, status }) => {
      const reason = status?.gone
        ? status.gone === 'revoked'
          ? 'was removed in Gemies'
          : 'was reconnected with a newer code'
        : status?.lastError
          ? `last error: ${describeError(status.lastError, now)}`
          : 'the service has not reported it yet';
      return `  ${nameOf(agentId)}: ${reason}`;
    });
    console.error(
      chalk.yellow(
        `The service is installed but ${waited.missing.length === 1 ? 'an agent is' : 'agents are'} not connected yet; it keeps trying.\n${why.join('\n')}\nSee \`gemies logs\` for the details.`,
      ),
    );
    process.exit(1);
  }
}

/**
 * `gemies serve` — what the service runs: every agent paired here, each in its own folder, until
 * the service is stopped. Exits 0 when nothing is left to serve (revoked agents), and non-zero when
 * Gemies keeps refusing, so the service manager restarts it.
 */
export async function serve(version = 'unknown'): Promise<void> {
  const home = daemonHome();
  const log = daemonLogger(home.log);
  if (!claimDaemonSlot(home.pidFile)) {
    console.error('Another Gemies daemon is already serving this machine (see `gemies status`).');
    process.exit(0);
  }
  const apiBaseUrl = apiBase();
  const agents = pairedAgents(apiBaseUrl).filter(connectable);
  if (agents.length === 0) {
    log('Nothing to serve: no agent is paired on this machine.');
    releaseDaemonSlot(home.pidFile);
    return;
  }

  const wsUrl = `${apiBaseUrl.replace(/^http/, 'ws')}/ws/external-agent`;
  const daemons: Daemon[] = [];
  // What `gemies connect` and `gemies status` read instead of the log.
  const reporter = createStatusReporter({ path: home.statusFile, version });
  log(`Serving ${agents.length} agent(s) from ${apiBaseUrl}`);
  for (const agent of agents) {
    reporter.track({ agentId: agent.agentId, name: agent.name, cli: agent.cli });
  }
  reporter.start();
  // One allowance for this computer, whichever connection carries (Gemies ADR 0053).
  const egressLimits = createEgressLimits({ store: egressUsageStore() });
  if (process.platform === 'linux') {
    // Whether it will outlive the login session: written where `gemies status` and tools can read it.
    void probeLinger(run, userInfo().uid).then((linger) => {
      if (linger !== 'yes') {
        reporter.setLingerProblem(linger === 'no' ? 'linger-disabled' : 'linger-unavailable');
      }
    });
  }
  for (const agent of agents) {
    let announced = false;
    const daemon = startDaemon({
      wsUrl,
      agentId: agent.agentId,
      agentName: agent.name,
      runtime: runtimeFor(agent.cli),
      cli: agent.cli,
      sessions: sessionStore(),
      allowedRoots,
      cwd: agent.cwd ?? homedir(),
      write: agent.write !== false,
      credential: agent.credential,
      // A ChatGPT agent has no tools in Gemies: it answers text only.
      ...(agent.cli === 'chatgpt'
        ? {
            chatgpt: {
              ...chatgptDaemonOptions(agent, apiBaseUrl, (m) => log(`[${agent.name}] ${m}`)),
              onStatus: (chatgpt) => reporter.chatgpt(agent.agentId, chatgpt),
            },
          }
        : {
            ...(agent.cli === 'network'
              ? { noTurns: true }
              : { toolsUrl: gemieToolsUrl(apiBaseUrl, agent.agentId) }),
            egress: {
              ...egressDaemonOptions(agent.agentId, apiBaseUrl, egressLimits),
              onStatus: (status) => reporter.egress(agent.agentId, status),
            },
          }),
      onState: (event) => reporter.event(agent.agentId, event),
      log: (message) => {
        if (message === 'connected') {
          // Every reconnect is logged; `connect` waits for the first one after it installed.
          log(`Connected: ${agent.name}`);
          if (!announced) console.log(`Connected: ${agent.name}`);
          announced = true;
          return;
        }
        log(`[${agent.name}] ${message}`);
      },
    });
    daemons.push(daemon);
    void daemon.done.then((exit) => {
      if (exit.reason === 'revoked' || exit.reason === 'unknown-agent') {
        forgetAgent(agent.agentId, agent.credential);
        // Removed in Gemies: the ChatGPT sign-in goes with it (revoked at OpenAI when reachable).
        if (agent.cli === 'chatgpt') void signOutChatgpt(log);
        log(`${agent.name} was removed in Gemies; this machine forgot it.`);
      } else if (exit.reason === 'credential-rejected') {
        forgetAgent(agent.agentId, agent.credential);
        log(`${agent.name} was reconnected with a newer code; this connection stopped.`);
      }
    });
  }

  const stopAll = () => {
    for (const daemon of daemons) daemon.stop();
    egressLimits.flush();
  };
  process.once('SIGINT', stopAll);
  process.once('SIGTERM', stopAll);

  const exits = await Promise.all(daemons.map((daemon) => daemon.done));
  reporter.stop();
  releaseDaemonSlot(home.pidFile);
  if (exits.some((exit) => exit.reason === 'auth-failed')) {
    log('Gemies kept refusing a connection; exiting so the service restarts this daemon.');
    process.exit(1);
  }
}

/** `gemies status` — the service, the agents it serves and its last log lines. */
export async function status(): Promise<void> {
  const home = daemonHome();
  const service = await manager();
  const state = await service.state();
  const { what, where } = service.describe();
  const lines = statusLines({
    manager: `${state.installed ? 'Installed' : 'Not installed'}: ${what} (${where}) — ${state.detail}`,
    live: liveStatus(home.statusFile),
    agents: pairedAgents(apiBase()),
    // Only systemd can tell more; the others are healthy when installed and running.
    problems: state.installed
      ? ((await service.problems?.()) ?? (state.running ? [] : (['service-stopped'] as const)))
      : [],
    lingerChecked: state.installed && service.problems !== undefined,
  });
  for (const line of lines) console.log(line);
  const tail = tailLines(home.log, 10).join('\n');
  if (tail)
    console.log(chalk.gray(`\nLast lines of ${home.log} (all of it: \`gemies logs\`):\n${tail}`));
  if (state.installed) console.log(chalk.gray('\nRemove it with `gemies disconnect`.'));
}

/**
 * `gemies logs` — the tail of the daemon's own log, and of the service's error log when it caught
 * anything. Works with no service installed: it says where it looked. With `--follow` it keeps
 * printing what the daemon writes until interrupted.
 */
export async function logs(options: { follow?: boolean; lines?: number }): Promise<void> {
  const home = daemonHome();
  const count = options.lines ?? DEFAULT_LOG_LINES;
  const main = tailLines(home.log, count);
  const errors = tailLines(home.errorLog, count);
  if (main.length === 0 && errors.length === 0 && !options.follow) {
    console.log(
      `No log yet. Looked in:\n  ${home.log}\n  ${home.errorLog}\nThe daemon writes it once \`gemies connect\` has installed the service.`,
    );
    return;
  }
  if (errors.length > 0) {
    console.log(chalk.gray(`== ${home.errorLog} (what the service itself caught) ==`));
    console.log(errors.join('\n'));
    console.log(chalk.gray(`== ${home.log} ==`));
  }
  if (main.length > 0) console.log(main.join('\n'));
  else if (options.follow) console.log(chalk.gray(`Waiting for ${home.log} …`));
  if (!options.follow) return;
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => controller.abort());
  await followFile({
    path: home.log,
    offset: sizeOf(home.log),
    write: (text) => process.stdout.write(text),
    signal: controller.signal,
  });
}

/** `gemies disconnect` — stop and remove the service; with `--forget`, the agents' credentials too. */
export async function disconnect(options: { forget?: boolean }): Promise<void> {
  const service = await manager();
  const { what } = service.describe();
  await service.uninstall();
  console.log(`Stopped and removed ${what}. Nothing of Gemies runs in the background now.`);
  // The ChatGPT sign-in is a credential at rest: `disconnect` removes it, and says how to finish.
  const hadChatgpt = chatgptAgents(apiBase()).length > 0;
  await signOutChatgpt();
  if (options.forget) {
    forgetAllAgents();
    console.log(
      'This machine forgot its agents and their credentials. Remove them in Gemies (Settings → Connect external Gemie) to revoke them there too.',
    );
  } else {
    console.log('The agents stay paired here: `gemies connect` installs the service again.');
    if (hadChatgpt) {
      console.log('ChatGPT needs signing in again first: `gemies connect --cli chatgpt`.');
    }
  }
}

/**
 * `gemies allow [folder]` — which folders sessions opened from Gemies may work in (ADR 0043).
 * Gemies only asks for a folder; this computer decides, and a folder outside what is allowed here is
 * refused. With no folder, lists them; `--remove` stops allowing one.
 */
export function allow(folder: string | undefined, options: { remove?: boolean }): void {
  if (folder === undefined) {
    const roots = allowedRoots();
    if (roots.length === 0) {
      console.log(
        'No folder is allowed for sessions opened from Gemies yet. Allow one with `gemies allow <folder>`.',
      );
    }
    for (const root of roots) console.log(root);
    return;
  }
  const path = resolve(expandHome(folder));
  if (options.remove) {
    console.log(
      disallowRoot(path) ? `No longer allowed: ${path}` : `${path} was not an allowed folder.`,
    );
    return;
  }
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    console.error(chalk.red(`${path} is not a folder on this computer.`));
    process.exit(1);
  }
  const real = realpathSync(path);
  console.log(
    allowRoot(real)
      ? chalk.green(`Sessions opened from Gemies may now work in ${real} and everything under it.`)
      : `${real} was already allowed.`,
  );
}

/** `gemies egress [on|off|status]` — browser routing through this computer (Gemies ADR 0053). */
export async function egress(action: string | undefined): Promise<void> {
  const code = await egressCommand(apiBase(), action);
  if (code !== 0) process.exit(code);
}

/** `gemies consent [--revoke|--grant]` — ChatGPT's consent on this computer (Gemies ADR 0047). */
export async function consent(options: { revoke?: boolean; grant?: boolean }): Promise<void> {
  const code = await consentCommand(apiBase(), options);
  if (code !== 0) process.exit(code);
}
