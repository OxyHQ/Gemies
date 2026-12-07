/**
 * Which way a gemie's browser session leaves (Gemies ADR 0053), decided HERE for both the gemie's
 * `browser_open` and the owner's live view, so what the person watches left the way the gemie's did.
 *
 *  - Routing applies only to a person's OWN gemie working for them (`egressUserId`,
 *    `browserEgressUser`), and only while they switched it on for a computer.
 *  - A session keeps its route for its whole life. One whose computer went away, or that no longer
 *    matches the setting, is refused until it is closed: nothing ever moves to another way out on
 *    its own.
 *  - With routing on and the computer unreachable, no browser opens. It never falls back to this
 *    host's address.
 */
import { randomBytes } from 'node:crypto';
import type { ActorRole, BrowserResult } from '@gemies/os-protocol';
import { getDb } from '../../db/index.js';
import { listExternalLinks } from '../../db/agents/externalAgentRepository.js';
import { computerIdOf, findActiveEgress } from '../../db/agents/externalEgressRepository.js';
import {
  type EgressAttach,
  EgressUnavailableError,
  type EgressUnavailableCode,
} from '../external-agents/egress-carrier.js';
import type { ComputerClient } from './computer-client.js';
import { GemiesOsError } from './computer-errors.js';

export interface BrowserRouteDependencies {
  /** The computer this person's browser leaves through, when routing is on. */
  activeComputer(userId: string): Promise<string | undefined>;
  /** The person's live connections on that computer, any of which can carry. */
  carriers(userId: string, computerId: string): Promise<string[]>;
  readiness(agentId: string): Promise<{ online: boolean; allowed: boolean }>;
  attach(agentId: string, input: EgressAttach): Promise<void>;
}

export const browserRouteDependencies: BrowserRouteDependencies = {
  async activeComputer(userId) {
    return (await findActiveEgress(getDb(), userId))?.computerId;
  },
  async carriers(userId, computerId) {
    const links = await listExternalLinks(getDb(), userId);
    return links
      .filter((link) => link.cli !== 'chatgpt' && computerIdOf(link) === computerId)
      .map((link) => link.agentId);
  },
  // Loaded on first use: the relay pulls the Oxy socket verifier in at import time.
  async readiness(agentId) {
    const { externalEgressReadiness } = await import('../external-agents/relay.js');
    return externalEgressReadiness(agentId);
  },
  async attach(agentId, input) {
    const { attachExternalEgress } = await import('../external-agents/relay.js');
    return attachExternalEgress(agentId, input);
  },
};

const UNAVAILABLE: Record<EgressUnavailableCode, string> = {
  computer_offline:
    'Routing through your computer is on, but that computer is not connected. Bring it online, or switch routing off in Settings.',
  not_allowed_on_computer:
    'Routing is on in Settings, but the computer has not allowed it. Run `gemies egress on` there, or switch routing off in Settings.',
  switched_off: 'Routing through your computer was switched off just now. Try again.',
  limit:
    'Routing through your computer has reached its limit for now. Try again later, or switch it off in Settings.',
  failed: 'The route through your computer could not be set up. Try again shortly.',
};

const unavailable = (code: EgressUnavailableCode) =>
  new GemiesOsError(`${UNAVAILABLE[code]} The browser was not opened.`, 409, 'egress_unavailable');

export async function openBrowser(
  input: {
    client: ComputerClient;
    actorId: string;
    egressUserId: string | null;
    url: string | undefined;
    by: ActorRole;
  },
  dependencies: BrowserRouteDependencies = browserRouteDependencies,
): Promise<BrowserResult> {
  const { client, actorId, egressUserId, url, by } = input;
  const computerId = egressUserId ? await dependencies.activeComputer(egressUserId) : undefined;
  // Direct. An open routed session is refused by the host rather than reused.
  if (!egressUserId || !computerId) return client.browserOpen(actorId, url, by);

  const status = await client.browserStatus(actorId);
  if (status.state === 'open') {
    if (status.route === 'computer') return client.browserOpen(actorId, url, by, 'keep');
    if (status.route === 'computer_lost') {
      throw new GemiesOsError(
        'The computer this browser session leaves through is no longer connected. Close the browser before opening it again.',
        409,
        'browser_route_lost',
      );
    }
    throw new GemiesOsError(
      'This browser session was opened before routing through your computer was switched on. Close the browser and open it again.',
      409,
      'browser_route_changed',
    );
  }

  let carrier: string | undefined;
  let connected = false;
  for (const agentId of await dependencies.carriers(egressUserId, computerId)) {
    const { online, allowed } = await dependencies.readiness(agentId);
    connected ||= online;
    if (online && allowed) {
      carrier = agentId;
      break;
    }
  }
  if (!carrier) throw unavailable(connected ? 'not_allowed_on_computer' : 'computer_offline');

  // This session's own credentials: nothing else can ever use this tunnel.
  const session = {
    sessionId: randomBytes(16).toString('hex'),
    secret: randomBytes(32).toString('hex'),
  };
  try {
    await dependencies.attach(carrier, { userId: egressUserId, actorId, session });
  } catch (error) {
    if (error instanceof EgressUnavailableError) throw unavailable(error.code);
    throw error;
  }
  return client.browserOpen(actorId, url, by, session);
}
