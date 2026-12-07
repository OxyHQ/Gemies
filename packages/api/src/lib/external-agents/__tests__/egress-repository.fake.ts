/** `externalEgressRepository` in memory, with the same rules the table and its index hold. */
import {
  EGRESS_CONSENT_VERSION,
  type EgressDisableReason,
} from '../../../domain/external-agent.js';

interface Row {
  computerId: string;
  ownerOxyUserId: string;
  consentVersion: string;
  consentAt: Date;
  disabledAt: Date | null;
}

export const egressStore = {
  rows: new Map<string, Row>(),
  events: [] as { computerId: string; kind: string; reason?: string }[],
  reset(): void {
    this.rows.clear();
    this.events.length = 0;
  },
};

const active = (row: Row | undefined) =>
  row !== undefined && row.disabledAt === null && row.consentVersion === EGRESS_CONSENT_VERSION;

export const fakeEgressRepository = {
  computerIdOf: (link: { agentId: string; machineId?: string | null }) =>
    link.machineId ?? link.agentId,
  egressActive: active,
  async listComputerEgress(_db: unknown, owner: string) {
    return [...egressStore.rows.values()].filter((row) => row.ownerOxyUserId === owner);
  },
  async findActiveEgress(_db: unknown, owner: string) {
    return [...egressStore.rows.values()].find(
      (row) => row.ownerOxyUserId === owner && active(row),
    );
  },
  async enableComputerEgress(
    _db: unknown,
    input: { ownerOxyUserId: string; computerId: string; now: Date },
  ) {
    const held = egressStore.rows.get(input.computerId);
    if (held && held.ownerOxyUserId !== input.ownerOxyUserId) return null;
    const switchedOff: string[] = [];
    for (const row of egressStore.rows.values()) {
      if (
        row.ownerOxyUserId === input.ownerOxyUserId &&
        row.computerId !== input.computerId &&
        row.disabledAt === null
      ) {
        row.disabledAt = input.now;
        switchedOff.push(row.computerId);
        egressStore.events.push({
          computerId: row.computerId,
          kind: 'disabled',
          reason: 'switched',
        });
      }
    }
    egressStore.rows.set(input.computerId, {
      computerId: input.computerId,
      ownerOxyUserId: input.ownerOxyUserId,
      consentVersion: EGRESS_CONSENT_VERSION,
      consentAt: input.now,
      disabledAt: null,
    });
    egressStore.events.push({ computerId: input.computerId, kind: 'enabled' });
    return { switchedOff };
  },
  async disableComputerEgress(
    _db: unknown,
    input: { ownerOxyUserId: string; computerId: string; reason: EgressDisableReason; now: Date },
  ) {
    const row = egressStore.rows.get(input.computerId);
    if (!row || row.ownerOxyUserId !== input.ownerOxyUserId || row.disabledAt !== null)
      return false;
    row.disabledAt = input.now;
    egressStore.events.push({
      computerId: input.computerId,
      kind: 'disabled',
      reason: input.reason,
    });
    return true;
  },
  async recordEgressSession() {},
  async egressBytesSince() {
    return 0;
  },
};
