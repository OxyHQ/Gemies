/**
 * The opt-in to route a browser through a computer (ADR 0053), against a real Postgres: off with no
 * row, one active computer per person, another person's row never writable, and an audit that holds
 * only counts.
 */
import { uuidv7 } from '@oxy.so/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EGRESS_CONSENT_VERSION } from '../../domain/external-agent';
import {
  createExternalLink,
  findExternalLink,
  replaceExternalLinkCredential,
} from '../agents/externalAgentRepository';
import {
  disableComputerEgress,
  egressBytesSince,
  enableComputerEgress,
  findActiveEgress,
  listComputerEgress,
  recordEgressSession,
} from '../agents/externalEgressRepository';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import { externalComputerEgress, externalEgressEvents } from '../schema/external-agents';

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});

afterAll(async () => closePostgres());

const eventsOf = async (computerId: string) =>
  (
    await db
      .select()
      .from(externalEgressEvents)
      .where(eq(externalEgressEvents.computerId, computerId))
      .orderBy(externalEgressEvents.createdAt)
  ).map((event) => [event.kind, event.reason]);

describe('routing opt-in', () => {
  it('accepts a network link', async () => {
    await expect(
      createExternalLink(db, {
        agentId: uuidv7(),
        ownerOxyUserId: 'egress-owner',
        cli: 'network',
        hostName: 'pi',
        credentialHash: 'h',
      }),
    ).resolves.toBeUndefined();
  });

  it('moves a reconnected gemie off the computer it was paired on', async () => {
    const link = {
      agentId: uuidv7(),
      ownerOxyUserId: `owner-${uuidv7()}`,
      cli: 'codex' as const,
      hostName: 'desk',
      credentialHash: 'h1',
      machineId: 'machine-a',
    };
    await createExternalLink(db, link);
    await replaceExternalLinkCredential(db, {
      ...link,
      hostName: 'laptop',
      credentialHash: 'h2',
      machineId: 'machine-b',
    });
    expect((await findExternalLink(db, link.agentId))?.machineId).toBe('machine-b');
  });

  it('is off until recorded, one computer at a time, and audited', async () => {
    const owner = `owner-${uuidv7()}`;
    const [desk, pi] = [uuidv7(), uuidv7()];
    expect(await findActiveEgress(db, owner)).toBeUndefined();

    expect(
      await enableComputerEgress(db, { ownerOxyUserId: owner, computerId: desk, now: new Date() }),
    ).toEqual({ switchedOff: [] });
    expect(await findActiveEgress(db, owner)).toMatchObject({
      computerId: desk,
      consentVersion: EGRESS_CONSENT_VERSION,
    });

    expect(
      await enableComputerEgress(db, { ownerOxyUserId: owner, computerId: pi, now: new Date() }),
    ).toEqual({ switchedOff: [desk] });
    expect((await findActiveEgress(db, owner))?.computerId).toBe(pi);
    expect(await eventsOf(desk)).toEqual([
      ['enabled', null],
      ['disabled', 'switched'],
    ]);

    const off = { ownerOxyUserId: owner, computerId: pi, reason: 'settings' as const };
    expect(await disableComputerEgress(db, { ...off, now: new Date() })).toBe(true);
    expect(await disableComputerEgress(db, { ...off, now: new Date() })).toBe(false);
    expect(await findActiveEgress(db, owner)).toBeUndefined();
    expect(await listComputerEgress(db, owner)).toHaveLength(2);
  });

  it('cannot hold two active computers for one person, whatever writes the rows', async () => {
    const owner = `owner-${uuidv7()}`;
    const row = () => ({
      computerId: uuidv7(),
      ownerOxyUserId: owner,
      consentVersion: EGRESS_CONSENT_VERSION,
      consentAt: new Date(),
    });
    await db.insert(externalComputerEgress).values(row());
    await expect(db.insert(externalComputerEgress).values(row())).rejects.toThrow();
  });

  it('never lets one person switch another’s computer', async () => {
    const computerId = uuidv7();
    const [alice, bob] = [`alice-${uuidv7()}`, `bob-${uuidv7()}`];
    await enableComputerEgress(db, { ownerOxyUserId: alice, computerId, now: new Date() });
    expect(
      await enableComputerEgress(db, { ownerOxyUserId: bob, computerId, now: new Date() }),
    ).toBeNull();
    expect(
      await disableComputerEgress(db, {
        ownerOxyUserId: bob,
        computerId,
        reason: 'settings',
        now: new Date(),
      }),
    ).toBe(false);
    expect((await findActiveEgress(db, alice))?.computerId).toBe(computerId);
    expect(await findActiveEgress(db, bob)).toBeUndefined();
  });

  it('adds up what a computer carried', async () => {
    const computerId = uuidv7();
    const session = { ownerOxyUserId: 'o', computerId, connections: 2 };
    await recordEgressSession(db, { ...session, bytesUp: 100, bytesDown: 3_000_000_000 });
    await recordEgressSession(db, { ...session, bytesUp: 1, bytesDown: 2 });
    expect(await egressBytesSince(db, computerId, new Date(Date.now() - 60_000))).toBe(
      3_000_000_103,
    );
    expect(await egressBytesSince(db, computerId, new Date(Date.now() + 60_000))).toBe(0);
  });
});
