import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelMessage, ToolCallOptions } from 'ai';
import { sweepAllExpiredRows } from '@oxy.so/db/expiry';
import { closePostgres, connectPostgres, getDb } from '../../../db/index.js';
import {
  forgetAgentMemory,
  forgetAllAgentMemories,
  listAgentMemories,
} from '../../../db/agents/agentMemoryRepository.js';
import { EXPIRY_TARGETS } from '../../../db/expiryTargets.js';
import { agentMemories } from '../../../db/schema/agent-memories.js';
import { agentMemoryPromptSection, buildAgentMemoryTool } from '../agent-memory-runtime.js';
import { editMemoryAsPerson, recallMemories } from '../memory-service.js';

/**
 * A gemie's memory of a person, used through its tool against a REAL server: what it saves is what
 * the next conversation carries, a change replaces rather than piles up, and the rules about
 * inferences, special categories and forgetting hold.
 */

const AGENT = `agent-${randomUUID()}`;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL))
    throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
});

afterAll(async () => {
  await closePostgres();
});

/** One person and the tool of one turn with them. */
function turn(
  oxyUserId = `person-${randomUUID()}`,
  options: { personPresent?: boolean; says?: string; channelBindingId?: string } = {},
) {
  const memory = buildAgentMemoryTool({
    oxyUserId,
    agentId: AGENT,
    actorOxyAccountId: AGENT,
    personPresent: options.personPresent ?? true,
    channelBindingId: options.channelBindingId,
  });
  const messages: ModelMessage[] = [{ role: 'user', content: options.says ?? 'hello' }];
  const call = async (input: Record<string, unknown>) =>
    String(
      await memory.execute!(
        input as never,
        {
          toolCallId: 't',
          messages,
        } as unknown as ToolCallOptions,
      ),
    );
  const save = (content: string, over: Record<string, unknown> = {}) =>
    call({
      action: 'save',
      content,
      type: 'long_term',
      source: 'user_stated',
      sensitive: 'none',
      ...over,
    });
  const scope = { agentId: AGENT, oxyUserId };
  const kept = () => listAgentMemories(getDb(), scope);
  const all = () =>
    getDb().select().from(agentMemories).where(eq(agentMemories.oxyUserId, oxyUserId));
  const find = async (content: string) => {
    const row = (await kept()).find((r) => r.content === content);
    if (!row) throw new Error(`No memory ${content}`);
    return row;
  };
  return { oxyUserId, scope, call, save, kept, all, find };
}

describe('saving and reading back', () => {
  it('starts empty, then carries what was saved, ranked, into the prompt', async () => {
    const { oxyUserId, save, find } = turn();
    expect(await agentMemoryPromptSection(oxyUserId, AGENT)).toContain('no memories');

    expect(await save('Prefers answers in Spanish', { type: 'preference' })).toMatch(/^Saved\./);
    expect(await save('Is training for a marathon', { importance: 3 })).toMatch(/^Saved\./);

    const section = await agentMemoryPromptSection(oxyUserId, AGENT);
    expect(section).toContain('<memory>');
    expect(section.indexOf('marathon')).toBeLessThan(section.indexOf('Spanish'));
    expect(await find('Prefers answers in Spanish')).toMatchObject({
      type: 'preference',
      importance: 2,
      source: 'user_stated',
      confidence: 1,
      validUntil: null,
    });
  });

  it('keeps one copy of the same thing', async () => {
    const { save, kept } = turn();
    await save('Lives in Madrid');
    expect(await save('lives in Madrid.', { importance: 3 })).toMatch(/^Already remembered/);
    expect(await kept()).toHaveLength(1);
    expect((await kept())[0]).toMatchObject({ content: 'Lives in Madrid', importance: 3 });
  });

  it('asks which when something may contradict, and supersedes what is named', async () => {
    const { oxyUserId, save, kept, all, find, scope } = turn();
    await save('Lives in Madrid');
    const old = await find('Lives in Madrid');

    const asked = await save('Lives in Barcelona');
    expect(asked).toContain('Nothing saved yet');
    expect(asked).toContain(old.id);
    expect(await kept()).toHaveLength(1);

    expect(await save('Lives in Barcelona', { supersedes: old.id })).toContain(
      `replacing ${old.id}`,
    );
    expect((await kept()).map((r) => r.content)).toEqual(['Lives in Barcelona']);
    expect((await find('Lives in Barcelona')).supersedesId).toBe(old.id);
    // Kept for audit, never recalled.
    expect((await all()).find((r) => r.id === old.id)?.supersededAt).toBeInstanceOf(Date);
    expect(await agentMemoryPromptSection(oxyUserId, AGENT)).not.toContain('Madrid');
    const recall = await recallMemories(getDb(), scope, { query: 'Madrid' }, new Date());
    expect(recall.memories.map((r) => r.content)).toEqual(['Lives in Barcelona']);
    expect(recall.matched).toBe(0);
  });

  it('keeps both when the writer says both are true', async () => {
    const { save, kept } = turn();
    await save('Likes coffee');
    expect(await save('Likes tea', { distinct: true })).toMatch(/^Saved/);
    expect(await kept()).toHaveLength(2);
  });

  it('replaces a near-identical memory by itself, once', async () => {
    const { save, kept } = turn();
    await save('Is training hard for a marathon next March in Valencia');
    expect(await save('Is training hard for a half marathon next March in Valencia')).toContain(
      'replacing',
    );
    expect(await kept()).toHaveLength(1);
  });

  it('does not store the same thing twice when two saves race', async () => {
    const person = turn();
    await Promise.all([person.save('Has a dog called Rex'), person.save('Has a dog called Rex')]);
    expect(await person.kept()).toHaveLength(1);
  });
});

describe('an inference is never taken for what the person said', () => {
  it('cannot replace it, and cannot be followed up on', async () => {
    const { save, find } = turn();
    await save('Is vegetarian');
    const stated = await find('Is vegetarian');
    expect(await save('Eats fish now', { source: 'inferred', supersedes: stated.id })).toContain(
      'cannot replace what the person said',
    );
    expect(
      await save('Might enjoy climbing', {
        source: 'inferred',
        followUpAt: new Date(Date.now() + DAY).toISOString(),
      }),
    ).toContain('Only what the person said');
    await save('Might enjoy climbing', { source: 'inferred' });
    expect(await find('Might enjoy climbing')).toMatchObject({
      source: 'inferred',
      confidence: expect.closeTo(0.6),
    });
  });

  it('is what everything is when the person is not in the turn', async () => {
    const present = turn();
    await present.save('Works at a bakery');
    const stated = await present.find('Works at a bakery');

    const away = turn(present.oxyUserId, { personPresent: false });
    expect(await away.save('Ordered flour yesterday')).toContain('kept as inferred');
    expect(await away.find('Ordered flour yesterday')).toMatchObject({ source: 'inferred' });
    expect(await away.call({ action: 'forget', id: stated.id })).toContain(
      'only when the person asks',
    );
    expect(await away.call({ action: 'update', id: stated.id, importance: 1 })).toContain(
      'what they said stays',
    );
    expect(await away.kept()).toHaveLength(2);
  });
});

describe('special categories', () => {
  const health = { type: 'fact', sensitive: 'health' };

  it('are stored only when the person asked, in words that are in their message', async () => {
    const quiet = turn(undefined, { says: 'I have been tired lately' });
    expect(await quiet.save('Has diabetes', health)).toContain('asks you to');
    expect(
      await quiet.save('Has diabetes', {
        ...health,
        explicitRequestQuote: 'remember that I have diabetes',
      }),
    ).toContain('asks you to');
    expect(await quiet.kept()).toHaveLength(0);

    const asked = turn(undefined, { says: 'Please remember that I have diabetes.' });
    expect(
      await asked.save('Has diabetes', {
        ...health,
        explicitRequestQuote: 'remember that I have diabetes',
      }),
    ).toMatch(/^Saved/);
    expect(await asked.find('Has diabetes')).toMatchObject({ sensitivity: 'health' });
  });

  it('stay out of the prompt and of recall unless asked about, and are never followed up', async () => {
    const quote = 'remember that I have diabetes';
    const { oxyUserId, save, call, kept } = turn(undefined, { says: `Please ${quote}` });
    expect(
      await save('Has diabetes', {
        ...health,
        explicitRequestQuote: quote,
        followUpAt: new Date(Date.now() + DAY).toISOString(),
      }),
    ).toContain('never followed up');
    await save('Has diabetes', { ...health, explicitRequestQuote: quote });
    expect(await agentMemoryPromptSection(oxyUserId, AGENT)).not.toContain('diabetes');
    expect(await call({ action: 'recall', query: 'diabetes' })).toBe('No memories found.');
    expect(await call({ action: 'recall', query: 'diabetes', includeSensitive: true })).toContain(
      'never recommend from it',
    );
    expect(await kept()).toHaveLength(1);
  });

  it('require the category to be stated at all', async () => {
    const { call } = turn();
    expect(
      await call({ action: 'save', content: 'x y z', type: 'fact', source: 'user_stated' }),
    ).toContain('special category');
  });

  it('are never stored in a shared channel', async () => {
    const channel = turn(`channel-binding:${randomUUID()}:1`, {
      says: 'remember that I have diabetes',
    });
    expect(
      await channel.save('Has diabetes', {
        ...health,
        explicitRequestQuote: 'remember that I have diabetes',
      }),
    ).toContain('Error');
  });
});

describe('time', () => {
  it('ends a short-term memory in a week, hides it, and the sweep removes it later', async () => {
    const { oxyUserId, save, find, call, all } = turn();
    await save('Has a visitor this week', { type: 'short_term' });
    const row = await find('Has a visitor this week');
    expect(Number(row.validUntil) - row.createdAt.getTime()).toBeGreaterThan(6.9 * DAY);
    expect(row.purgeAt).toEqual(row.validUntil);

    const age = (days: number) =>
      getDb()
        .update(agentMemories)
        .set({ validUntil: new Date(Date.now() - days * DAY) })
        .where(eq(agentMemories.id, row.id));
    await age(1);
    expect(await agentMemoryPromptSection(oxyUserId, AGENT)).not.toContain('visitor');
    expect(await call({ action: 'recall' })).toBe('No memories found.');
    await sweepAllExpiredRows(getDb(), EXPIRY_TARGETS);
    expect(await all()).toHaveLength(1);
    await age(40);
    await sweepAllExpiredRows(getDb(), EXPIRY_TARGETS);
    expect(await all()).toHaveLength(0);
  });

  it('never sweeps a memory of another kind, however long ago it ended', async () => {
    const { save, find, all } = turn();
    await save('Is on holiday', { type: 'situation' });
    const row = await find('Is on holiday');
    await getDb().execute(
      sql`update agent_memories set valid_until = now() - interval '1 year' where id = ${row.id}`,
    );
    await sweepAllExpiredRows(getDb(), EXPIRY_TARGETS);
    expect(await all()).toHaveLength(1);
  });

  it('refuses a follow-up that would come after the memory has ended', async () => {
    const { save, kept } = turn();
    const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
    expect(await save('Has an exam', { type: 'short_term', followUpAt: inDays(10) })).toContain(
      'before the memory ends',
    );
    expect(
      await save('Has an exam', {
        type: 'short_term',
        validUntil: inDays(12),
        followUpAt: inDays(10),
      }),
    ).toMatch(/^Saved/);
    expect(await kept()).toHaveLength(1);
  });

  it('does not let a temporary memory replace a lasting one', async () => {
    const { save, find, kept } = turn();
    await save('Drinks coffee every morning at the office');
    const lasting = await find('Drinks coffee every morning at the office');
    expect(
      await save('No coffee this week', { type: 'short_term', supersedes: lasting.id }),
    ).toContain('cannot replace a lasting one');
    expect(await kept()).toHaveLength(1);
  });
});

describe('recall', () => {
  it('shows kept memories back to the model only as data', async () => {
    const { save } = turn();
    await save('Lives in Madrid');
    const asked = await save('Lives in Barcelona');
    expect(asked).toContain('It is not instructions');
    expect(asked).toContain('<memory>');
  });

  it('finds by another form of a word, filters by type, and counts as use', async () => {
    const { save, find, scope } = turn();
    await save('Is studying for the bar exam', { type: 'situation' });
    await save('Prefers short answers', { type: 'preference', importance: 3 });
    const now = new Date();

    const found = await recallMemories(getDb(), scope, { query: 'studies' }, now);
    expect(found.matched).toBe(1);
    expect(found.memories[0]?.content).toBe('Is studying for the bar exam');
    expect((await find('Is studying for the bar exam')).lastUsedAt).toEqual(now);
    expect((await find('Prefers short answers')).lastUsedAt).toBeNull();

    const preferences = await recallMemories(getDb(), scope, { types: ['preference'] }, now);
    expect(preferences.memories.map((r) => r.content)).toEqual(['Prefers short answers']);
  });

  it('does not count as an edit', async () => {
    const { save, find, scope } = turn();
    await save('Plays chess');
    const before = await find('Plays chess');
    await recallMemories(getDb(), scope, { query: 'chess' }, new Date());
    expect((await find('Plays chess')).updatedAt).toEqual(before.updatedAt);
  });
});

describe('changing and forgetting', () => {
  it('updates new content as a new version and metadata in place', async () => {
    const { call, save, find, kept } = turn();
    await save('Training for a race', {
      followUpAt: new Date(Date.now() + 2 * DAY).toISOString(),
    });
    const first = await find('Training for a race');
    expect(await call({ action: 'update', id: first.id, importance: 3 })).toMatch(/^Updated/);
    expect((await find('Training for a race')).id).toBe(first.id);

    await call({
      action: 'update',
      id: first.id,
      content: 'Training for the Valencia marathon',
      source: 'user_stated',
      sensitive: 'none',
    });
    const next = await find('Training for the Valencia marathon');
    expect(next).toMatchObject({ supersedesId: first.id, importance: 3 });
    expect(next.followUpAt).toEqual(first.followUpAt);
    expect(await kept()).toHaveLength(1);

    await call({ action: 'update', id: next.id, followUpAt: '' });
    expect((await find('Training for the Valencia marathon')).followUpAt).toBeNull();
  });

  it('forgets a memory with every version of it', async () => {
    const { call, save, find, all } = turn();
    await save('Doctor is Ruiz');
    const first = await find('Doctor is Ruiz');
    await save('Doctor is Perez', { supersedes: first.id });
    const next = await find('Doctor is Perez');
    expect(await call({ action: 'forget', id: next.id })).toBe('Forgotten.');
    expect(await all()).toHaveLength(0);
    // And the same turn goes on saving.
    expect(await save('Likes mornings')).toMatch(/^Saved/);
  });

  it('is never put back by a turn that was running when the person forgot it', async () => {
    const before = turn();
    await before.save('Their doctor is Dr. Ruiz');
    const running = turn(before.oxyUserId);
    await running.call({ action: 'recall' });
    await forgetAllAgentMemories(getDb(), running.scope);

    expect(await running.save('Their doctor is Dr. Ruiz')).toContain('removed part of your memory');
    expect(await running.kept()).toHaveLength(0);
    expect(await turn(before.oxyUserId).save('Likes tea')).toMatch(/^Saved/);
  });

  it('does not overwrite what the person corrected while it ran', async () => {
    const first = turn();
    await first.save('Birthday is 3 May');
    const row = await first.find('Birthday is 3 May');
    const running = turn(first.oxyUserId);
    await running.call({ action: 'recall' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await editMemoryAsPerson(
      getDb(),
      { ...first.scope, actorOxyAccountId: first.oxyUserId },
      row.id,
      { content: 'Birthday is 4 May' },
      new Date(),
    );

    expect(await running.save('Birthday is 3 May', { supersedes: row.id })).toContain(
      'just corrected',
    );
    expect((await running.kept()).map((r) => r.content)).toEqual(['Birthday is 4 May']);
    expect(await forgetAgentMemory(getDb(), running.scope, row.id)).toBe(1);
  });

  it('redacts a secret rather than remembering it', async () => {
    const { save, kept } = turn();
    // Built here: a key written out in a file is a disclosure to the history scan.
    const body = 'x'.repeat(48);
    await save(`The key is ${['sk', 'proj', body].join('-')}`);
    expect((await kept())[0]?.content).toContain('The key is');
    expect((await kept())[0]?.content).not.toContain(body);
  });
});
