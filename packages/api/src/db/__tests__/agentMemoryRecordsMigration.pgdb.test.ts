import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import {
  forgetAgentMemory,
  forgetAllAgentMemories,
  listAgentMemories,
} from '../agents/agentMemoryRepository';
import { agentMemories } from '../schema/agent-memories';
import { agentMemoryDocuments, agentMemoryJournal } from '../schema/agent-runtime';

/**
 * 0197: the file memory becomes records. The suite's database was migrated from empty, so the
 * migration is replayed over files shaped like the ones the `memory` tool wrote.
 */

const REWRITE = fileURLToPath(
  new URL('../../../drizzle/0197_agent_memory_documents_to_records.sql', import.meta.url),
);

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set; vitest.pg.globalSetup.ts must run.');
  db = connected;
});

afterAll(async () => {
  await closePostgres();
});

const migrate = () => db.execute(sql.raw(readFileSync(REWRITE, 'utf8')));

async function file(
  scope: { agentId: string; oxyUserId: string },
  path: string,
  content: string,
  writer?: string,
) {
  const [document] = await db
    .insert(agentMemoryDocuments)
    .values({
      ...scope,
      path,
      content,
      contentHash: 'h',
      createdAt: new Date('2026-01-02T03:04:05Z'),
      updatedAt: new Date('2026-02-03T04:05:06Z'),
    })
    .returning();
  if (!document) throw new Error('The file was not inserted');
  if (writer) {
    await db.insert(agentMemoryJournal).values({
      ...scope,
      documentId: document.id,
      actorOxyAccountId: writer,
      origin: 'agent',
      afterHash: 'h',
      afterContent: content,
    });
  }
  return document;
}

const scopeOf = () => ({ agentId: `agent-${randomUUID()}`, oxyUserId: `person-${randomUUID()}` });

const records = (scope: { oxyUserId: string }) =>
  db
    .select()
    .from(agentMemories)
    .where(eq(agentMemories.oxyUserId, scope.oxyUserId))
    .orderBy(asc(agentMemories.createdAt));

const INDEX = [
  '# About them',
  '',
  '## Work',
  '- Works at a bakery',
  '  - starts at 5am',
  '* Prefers tea',
  '',
  'Is training for a marathon.\r',
  '---',
  '## Pets',
  '## Allergic to cats',
  '```',
  'grid = 3',
  '',
  'size = 2',
  '```',
  '- Prefers tea',
].join('\n');

describe('0197: file memory to records', () => {
  it('keeps every line as a long-term memory the person said, importance 2', async () => {
    const scope = scopeOf();
    const index = await file(scope, 'MEMORY.md', INDEX, 'bot-account');
    await file(scope, 'memory/training.md', '# Plan\n4 runs a week\n');

    await migrate();

    const rows = await records(scope);
    expect(rows.map((row) => row.content).sort()).toEqual(
      [
        'Work: Works at a bakery\n  - starts at 5am',
        'Work: Prefers tea',
        'Work: Is training for a marathon.',
        'Pets',
        'Allergic to cats: ```\ngrid = 3\n\nsize = 2\n```',
        'Allergic to cats: Prefers tea',
        'training: Plan: 4 runs a week',
      ].sort(),
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        type: 'long_term',
        source: 'user_stated',
        importance: 2,
        confidence: 1,
        sensitivity: null,
        validUntil: null,
        followUpAt: null,
        purgeAt: null,
        updatedAt: new Date('2026-02-03T04:05:06Z'),
      });
    }
    expect(rows.find((row) => row.content === 'Work: Prefers tea')).toMatchObject({
      actorOxyAccountId: 'bot-account',
      sourceDocumentId: index.id,
    });
    // Nothing was taken from the files.
    const [kept] = await db
      .select()
      .from(agentMemoryDocuments)
      .where(eq(agentMemoryDocuments.id, index.id));
    expect(kept?.content).toBe(INDEX);
  });

  it('keeps each person’s apart, and running twice adds nothing', async () => {
    const mine = scopeOf();
    const theirs = { agentId: mine.agentId, oxyUserId: `person-${randomUUID()}` };
    await file(mine, 'MEMORY.md', 'Likes jazz\nLikes jazz\n');
    await file(theirs, 'MEMORY.md', 'Likes jazz\n');
    await file(scopeOf(), 'MEMORY.md', '\n\n---\n');

    await migrate();
    await migrate();

    expect(await records(mine)).toHaveLength(1);
    expect(await records(theirs)).toHaveLength(1);
  });

  it('forgets the file with a record that came from it', async () => {
    const scope = scopeOf();
    const document = await file(scope, 'MEMORY.md', 'Doctor is Ruiz\nLikes jazz\n', 'bot');
    await file(scope, 'memory/other.md', 'Plays chess\n');
    await migrate();
    const doctor = (await listAgentMemories(db, scope)).find((r) => r.content === 'Doctor is Ruiz');
    if (!doctor) throw new Error('The file was not migrated');

    await forgetAgentMemory(db, scope, doctor.id);

    expect(
      await db.select().from(agentMemoryDocuments).where(eq(agentMemoryDocuments.id, document.id)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(agentMemoryJournal)
        .where(eq(agentMemoryJournal.documentId, document.id)),
    ).toEqual([]);
    // The other lines are records already.
    expect((await listAgentMemories(db, scope)).map((r) => r.content).sort()).toEqual([
      'Likes jazz',
      'other: Plays chess',
    ]);

    await forgetAllAgentMemories(db, scope);
    expect(
      await db
        .select()
        .from(agentMemoryDocuments)
        .where(eq(agentMemoryDocuments.oxyUserId, scope.oxyUserId)),
    ).toEqual([]);
  });
});
