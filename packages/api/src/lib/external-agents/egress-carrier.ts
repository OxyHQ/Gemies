/**
 * What one daemon connection can carry for its person's browser (ADR 0053): whether the computer
 * allows it, whether the person switched it on, and the tunnels open over this socket.
 *
 * Both have to say yes, and the browser has to be the link owner's. Anything that ends either —
 * the switch, the computer's own refusal, the socket, the link — closes every tunnel at once.
 */
import type { EgressSession } from '@gemies/os-protocol';
import { decodeEgressFrame } from '@gemies/os-protocol';
import { getDb } from '../../db/index.js';
import {
  disableComputerEgress,
  egressActive,
  egressBytesSince,
  findActiveEgress,
  recordEgressSession,
} from '../../db/agents/externalEgressRepository.js';
import { EGRESS_MAX_TUNNELS, type ServerFrame } from '../../domain/external-agent.js';
import { log } from '../logger.js';
import {
  type EgressBudget,
  EgressTunnel,
  type EgressTotals,
  type EgressUpstream,
} from './egress-tunnel.js';

export const EGRESS_UNAVAILABLE_CODES = [
  /** No daemon of that computer is connected anywhere. */
  'computer_offline',
  /** The computer itself has not allowed it, or has taken it back. */
  'not_allowed_on_computer',
  /** The person has not switched it on for this computer, or has switched it off. */
  'switched_off',
  /** The day's bytes or the sessions at once are used up. */
  'limit',
  /** The tunnel could not be opened. */
  'failed',
] as const;
export type EgressUnavailableCode = (typeof EGRESS_UNAVAILABLE_CODES)[number];

export class EgressUnavailableError extends Error {
  constructor(
    readonly code: EgressUnavailableCode,
    message = `The route through the computer is not available (${code})`,
  ) {
    super(message);
    this.name = 'EgressUnavailableError';
  }
}

export interface EgressAttach {
  /** Whose browser this is: only the link owner's is carried. */
  userId: string;
  /** The GemiesOS actor whose session leaves this way. */
  actorId: string;
  session: EgressSession;
}

/** What the carrier needs from the rest of the API; tests give it their own. */
export interface EgressDependencies {
  dial(actorId: string, session: EgressSession): Promise<EgressUpstream>;
  /** The person's one active opt-in, if any. */
  activeFor(ownerOxyUserId: string): Promise<{ computerId: string; consentAt: Date } | undefined>;
  switchOff(input: { ownerOxyUserId: string; computerId: string }): Promise<boolean>;
  record(input: EgressTotals & { ownerOxyUserId: string; computerId: string }): Promise<void>;
  bytesSince(computerId: string, since: Date): Promise<number>;
}

export const egressDependencies: EgressDependencies = {
  async dial(actorId, session) {
    // Loaded on first use: the client pulls in the workload identity and the AWS SDK.
    const { openBrowserEgress } = await import('../computer/computer-client.js');
    return openBrowserEgress(actorId, session);
  },
  async activeFor(ownerOxyUserId) {
    const row = await findActiveEgress(getDb(), ownerOxyUserId);
    return egressActive(row) && row
      ? { computerId: row.computerId, consentAt: row.consentAt }
      : undefined;
  },
  switchOff: ({ ownerOxyUserId, computerId }) =>
    disableComputerEgress(getDb(), {
      ownerOxyUserId,
      computerId,
      reason: 'computer',
      now: new Date(),
    }),
  record: (input) => recordEgressSession(getDb(), input),
  bytesSince: (computerId, since) => egressBytesSince(getDb(), computerId, since),
};

export interface EgressCarrierOptions {
  computerId: string;
  ownerOxyUserId: string;
  /** Where the daemon's connection comes from, which it is told to refuse to dial. */
  publicAddress?: string;
  sendFrame: (frame: ServerFrame) => void;
  sendBinary: (data: Buffer) => void;
  /** The computer's allowance on this instance, shared by its connections. */
  budget: EgressBudget;
  dependencies: EgressDependencies;
}

export class EgressCarrier {
  /** The computer's own yes, as its daemon last said. */
  allowed = false;
  private readonly tunnels = new Map<number, EgressTunnel>();
  private nextChannel = 1;
  /** Moves on every teardown, so a tunnel still being dialled does not outlive it. */
  private generation = 0;
  private closed = false;

  constructor(private readonly options: EgressCarrierOptions) {}

  get busy(): boolean {
    return this.tunnels.size > 0;
  }

  private async active(): Promise<{ computerId: string; consentAt: Date } | undefined> {
    const row = await this.options.dependencies.activeFor(this.options.ownerOxyUserId);
    return row?.computerId === this.options.computerId ? row : undefined;
  }

  /**
   * Reads whether the person's switch is on for this computer, tells the daemon, and ends the
   * tunnels when it is not.
   */
  async refresh(): Promise<void> {
    const row = await this.active();
    if (this.closed) return;
    if (!row) this.endTunnels();
    const { publicAddress } = this.options;
    this.options.sendFrame({
      type: 'egress',
      active: row !== undefined,
      ...(row ? { consentAt: row.consentAt.toISOString() } : {}),
      ...(publicAddress ? { publicAddress } : {}),
    });
  }

  /** The daemon's word on this computer's own consent. */
  async computerSays(allowed: boolean, revoke: boolean): Promise<void> {
    this.allowed = allowed;
    if (!allowed) this.endTunnels();
    if (!revoke) return;
    await this.options.dependencies.switchOff({
      ownerOxyUserId: this.options.ownerOxyUserId,
      computerId: this.options.computerId,
    });
    await this.refresh();
  }

  async attach(input: EgressAttach): Promise<void> {
    const { dependencies, budget, computerId, ownerOxyUserId } = this.options;
    // Only the link owner's own browser: every actor id ends in the person it belongs to.
    if (input.userId !== ownerOxyUserId || !input.actorId.endsWith(`:user:${ownerOxyUserId}`)) {
      throw new EgressUnavailableError('switched_off');
    }
    if (!this.allowed) throw new EgressUnavailableError('not_allowed_on_computer');
    const generation = this.generation;
    if (!(await this.active())) throw new EgressUnavailableError('switched_off');
    if (this.tunnels.size >= EGRESS_MAX_TUNNELS) throw new EgressUnavailableError('limit');
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    budget.seed(await dependencies.bytesSince(computerId, startOfDay));
    if (budget.exhausted()) throw new EgressUnavailableError('limit');

    let upstream: EgressUpstream;
    try {
      upstream = await dependencies.dial(input.actorId, input.session);
    } catch (err: unknown) {
      log.general.warn({ err, computerId }, 'Could not open a browser egress tunnel');
      throw new EgressUnavailableError('failed');
    }
    // Switched off, refused or disconnected while the host was waking.
    const stillOn = await this.active();
    if (this.closed || generation !== this.generation || !this.allowed || !stillOn) {
      upstream.close();
      throw new EgressUnavailableError('switched_off');
    }
    const channel = this.nextChannel++;
    const tunnel = new EgressTunnel({
      channel,
      upstream,
      toComputer: this.options.sendBinary,
      budget,
      onClosed: (totals) => {
        this.tunnels.delete(channel);
        void dependencies
          .record({ ownerOxyUserId, computerId, ...totals })
          .catch((err: unknown) =>
            log.general.warn({ err, computerId }, 'Could not record a browser egress session'),
          );
      },
    });
    // The host closed it before it could be kept: nothing would ever remove it.
    if (tunnel.ended) throw new EgressUnavailableError('failed');
    this.tunnels.set(channel, tunnel);
  }

  fromDaemon(data: Buffer): void {
    const frame = decodeEgressFrame(data);
    if (frame) this.tunnels.get(frame.channel)?.fromComputer(data);
  }

  private endTunnels(): void {
    this.generation += 1;
    for (const tunnel of [...this.tunnels.values()]) tunnel.close();
  }

  /** The socket or the link is gone. */
  close(): void {
    this.closed = true;
    this.allowed = false;
    this.endTunnels();
  }
}
