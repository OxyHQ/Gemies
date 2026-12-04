/**
 * What a pairing keeps and says: the folder and the access level of each agent. Pure, so what
 * `gemies connect` decides about them is tested without a config file.
 *
 * A coding CLI (Claude Code, Codex, OpenCode) starts READ-ONLY: it may edit files only when the person
 * passes `--write`. An agent already paired keeps the value stored for it unless a flag says
 * otherwise. The `chatgpt` and `network` kinds have neither a folder nor a write concept.
 */
import { homedir } from 'node:os';
import type { PairedAgent } from './state.js';

export interface AccessFlags {
  /** `--write`. */
  readonly write?: boolean;
  /** `--read-only`, kept for scripts written when write was the default: now an explicit no-op. */
  readonly readOnly?: boolean;
}

/** The kinds that work in a folder and may edit files in it. */
export const hasFileAccess = (cli: string): boolean => cli !== 'chatgpt' && cli !== 'network';

/** Both flags at once contradict each other. */
export function conflictingFlags(flags: AccessFlags): boolean {
  return flags.write === true && flags.readOnly === true;
}

/** True when a flag asks to change the access level of agents already paired. */
export const changesAccess = (flags: AccessFlags): boolean =>
  flags.write === true || flags.readOnly === true;

/**
 * The `write` value to store. A flag decides when given; otherwise an agent already paired keeps what
 * is stored (even nothing, the Codea 3.x state, which meant it could edit); a new one is read-only.
 */
export function resolveWrite(
  flags: AccessFlags,
  existing: Pick<PairedAgent, 'write'> | undefined,
): boolean | undefined {
  if (flags.write === true) return true;
  if (flags.readOnly === true) return false;
  return existing !== undefined ? existing.write : false;
}

/** The agent as this machine stores it after a pairing or a change of folder or access. */
export function pairedRecord(input: {
  agent: PairedAgent;
  existing?: PairedAgent;
  flags: AccessFlags;
  /** The folder to work in; omitted keeps the stored one. */
  cwd?: string;
}): PairedAgent {
  const { agent, existing, flags } = input;
  if (!hasFileAccess(agent.cli)) return agent;
  const write = resolveWrite(flags, existing);
  const cwd = input.cwd ?? existing?.cwd;
  return {
    ...agent,
    ...(cwd !== undefined ? { cwd } : {}),
    ...(write !== undefined ? { write } : {}),
  };
}

/** Whether the agent may edit files. A value never stored (Codea 3.x) means it always could. */
export const canWrite = (agent: Pick<PairedAgent, 'write'>): boolean => agent.write !== false;

/** The lines `connect` and `status` show for an agent's folder and access. Nothing for ChatGPT. */
export function accessLines(agent: PairedAgent): string[] {
  if (!hasFileAccess(agent.cli)) return [];
  const where = agent.cwd ?? homedir();
  return [
    `Works in: ${where}`,
    canWrite(agent)
      ? `Access: can edit files in ${where}`
      : 'Access: read-only — pass --write to let it edit files',
  ];
}

/** What to tell a person whose agent was paired by Codea 3.x and holds no credential of its own. */
export function reconnectHint(agent: Pick<PairedAgent, 'name' | 'cli'>): string {
  return `${agent.name} was paired by an older version and needs reconnecting once: create a code in Gemies (Settings → Connect external Gemie) and run \`gemies connect <code> --cli ${agent.cli}\`.`;
}
