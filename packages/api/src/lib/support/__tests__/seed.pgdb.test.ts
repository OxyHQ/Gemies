/**
 * Publishing a support gemie once Oxy has minted her account (`seed.ts`), and who may write the grant
 * that makes a gemie one. Real rows, a fake Oxy.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, findAgentById, updateAgent } from '../../../db/agents/agentRepository.js';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index.js';
import { agents } from '../../../db/schema/index.js';
import { publishSupportGemie, type SupportSeedOxy } from '../seed.js';
import { OXANA_GEMIE_ID } from '../tenants.js';

const PENDING = 'pending-oxy-account:oxana';
const target = { agentId: OXANA_GEMIE_ID, handle: 'oxana' };

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});
afterAll(() => closePostgres());
beforeEach(async () => {
  await db
    .update(agents)
    .set({
      oxyAccountId: PENDING,
      authorOxyUserId: PENDING,
      ownerOxyAccountId: null,
      isPublished: false,
    })
    .where(eq(agents.id, OXANA_GEMIE_ID));
});

const fakeOxy = (over: Partial<SupportSeedOxy> = {}) => ({
  profile: vi.fn(over.profile ?? (async () => ({ id: 'oxy-oxana', kind: 'bot' }))),
  parent: vi.fn(over.parent ?? (async () => 'oxy-org')),
});

/** The columns the step owns. */
async function row() {
  const [found] = await db
    .select({
      account: agents.oxyAccountId,
      author: agents.authorOxyUserId,
      owner: agents.ownerOxyAccountId,
      published: agents.isPublished,
    })
    .from(agents)
    .where(eq(agents.id, OXANA_GEMIE_ID));
  return found;
}
const untouched = { account: PENDING, author: PENDING, owner: null, published: false };

describe('publishing Oxana', () => {
  it('gives her the account, its parent and the listing, once Oxy answers her handle', async () => {
    const oxy = fakeOxy();
    expect(await publishSupportGemie(target, oxy)).toBe('published');
    expect(oxy.profile).toHaveBeenCalledWith('oxana');
    expect(oxy.parent).toHaveBeenCalledWith('oxy-oxana');
    expect(await row()).toEqual({
      account: 'oxy-oxana',
      author: 'oxy-oxana',
      owner: 'oxy-org',
      published: true,
    });
    // Nothing else about her moved.
    expect((await findAgentById(db, OXANA_GEMIE_ID))?.capabilityGrants).toEqual(['support:oxy']);
  });

  it('does nothing the second time, and never undoes an unlisting made since', async () => {
    await publishSupportGemie(target, fakeOxy());
    await db.update(agents).set({ isPublished: false }).where(eq(agents.id, OXANA_GEMIE_ID));
    const before = await row();
    const again = fakeOxy({ profile: async () => ({ id: 'another', kind: 'bot' }) });
    expect(await publishSupportGemie(target, again)).toBe('unchanged');
    expect(again.profile).not.toHaveBeenCalled();
    expect(again.parent).not.toHaveBeenCalled();
    expect(await row()).toEqual(before);
  });

  it('waits, without failing, while the account does not exist', async () => {
    expect(await publishSupportGemie(target, fakeOxy({ profile: async () => null }))).toBe(
      'pending',
    );
    expect(await row()).toEqual(untouched);
  });

  it('never becomes a person, or an unknown kind of account, that holds the handle', async () => {
    for (const kind of ['personal', undefined]) {
      const oxy = fakeOxy({ profile: async () => ({ id: 'somebody', ...(kind && { kind }) }) });
      expect(await publishSupportGemie(target, oxy)).toBe('pending');
      expect(await row()).toEqual(untouched);
    }
  });

  it('never fails the deploy when Oxy cannot answer', async () => {
    const down = fakeOxy({
      profile: async () => {
        throw new Error('503');
      },
    });
    expect(await publishSupportGemie(target, down)).toBe('failed');
    expect(await row()).toEqual(untouched);
  });

  it('publishes her even when Oxy will not say who owns her, and asks again next time', async () => {
    const silent = fakeOxy({
      parent: async () => {
        throw new Error('403');
      },
    });
    expect(await publishSupportGemie(target, silent)).toBe('published');
    expect(await row()).toMatchObject({ account: 'oxy-oxana', owner: null, published: true });

    expect(await publishSupportGemie(target, fakeOxy())).toBe('unchanged');
    expect(await row()).toMatchObject({ account: 'oxy-oxana', owner: 'oxy-org' });
    // And an owner, once known, is never written over.
    await publishSupportGemie(target, fakeOxy({ parent: async () => 'somebody-else' }));
    expect((await row())?.owner).toBe('oxy-org');
  });
});

describe('the operator’s grant', () => {
  const input = (account: string, capabilityGrants: string[]) => ({
    character: {
      shape: 'capsule' as const,
      eyes: 'oval' as const,
      eyewear: 'none' as const,
      accessory: 'none' as const,
    },
    identity: { source: 'oxy' as const, oxyAccountId: account },
    ownerOxyAccountId: 'someone',
    tagline: 't',
    description: 'd',
    authorOxyUserId: 'someone',
    category: 'research' as const,
    capabilityGrants,
  });

  it('cannot be created or edited onto a gemie', async () => {
    const made = await createAgent(db, input('oxy-bot-grant', ['support:oxy', 'web']));
    expect(made.capabilityGrants).toEqual(['web']);
    const edited = await updateAgent(db, made._id, { capabilityGrants: ['support:oxy', 'web'] });
    expect(edited?.capabilityGrants).toEqual(['web']);
  });

  it('is kept by an edit of the gemie that has it', async () => {
    const edited = await updateAgent(db, OXANA_GEMIE_ID, { capabilityGrants: [] });
    expect(edited?.capabilityGrants).toEqual(['support:oxy']);
  });
});
