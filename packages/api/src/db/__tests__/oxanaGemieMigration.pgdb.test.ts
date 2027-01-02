import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findAgentById } from '../agents/agentRepository';
import { avatarCharacterFor } from '@oxy.so/contracts';
import { OXANA_GEMIE_ID, SUPPORT_GEMIE_NAME } from '../../lib/support/tenants';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';

/**
 * 0216: Oxana, Oxy's support gemie, is an ordinary `agents` row seeded by id, with one grant (the Oxy
 * tenant's support), no mailbox and no tasks, public but not yet listed (her Oxy account is minted by
 * Oxy's registry, as Alia's was, and `lib/support/seed.ts` writes it).
 */

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});

afterAll(async () => {
  await closePostgres();
});

describe('0216: Oxana is a gemie like every other', () => {
  it('is seeded by the id the support lane names her by', async () => {
    const oxana = await findAgentById(db, OXANA_GEMIE_ID);
    expect(oxana).not.toBeNull();
    expect(oxana).toMatchObject({
      id: OXANA_GEMIE_ID,
      identity: { source: 'oxy', oxyAccountId: 'pending-oxy-account:oxana' },
      ownerOxyAccountId: null,
      category: 'support',
      access: 'public',
      isPublished: false,
      memoryStore: 'gemie',
      reach: 'grants',
      mailbox: false,
      taskAuthority: 'session',
      capabilityGrants: ['support:oxy'],
    });
    expect(oxana?.tagline).toContain('support');
    // Her look is what every new gemie's is: picked by `avatarCharacterFor`, not drawn by hand.
    expect(oxana?.character).toEqual(avatarCharacterFor(OXANA_GEMIE_ID));
    // Her name is her account's; this is what the service calls her where there is no account to ask.
    expect(SUPPORT_GEMIE_NAME).toBe('Oxana');
  });
});
