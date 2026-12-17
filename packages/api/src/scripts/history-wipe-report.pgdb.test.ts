import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../db/index';
import { chatAnalytics } from '../db/schema/usage';
import { conversations, messages } from '../db/schema/chat';
import { ALIA_GEMIE_ID } from '../domain/alia-gemie';
import { historyWipeReport } from './history-wipe-report';

let db: ApiDatabase;

beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('DATABASE_URL is not set');
  db = connected;
});

afterAll(async () => {
  await closePostgres();
});

const SINCE = new Date('2026-12-01T00:00:00Z');

async function conversation(
  user: string,
  created: Date,
  turns: number,
  stored: number,
  firstStored: Date,
) {
  const id = randomUUID();
  await db.insert(conversations).values({
    oxyUserId: user,
    conversationId: id,
    agentId: ALIA_GEMIE_ID,
    createdAt: created,
    updatedAt: firstStored,
  } as never);
  for (let i = 0; i < turns; i += 1) {
    await db.insert(chatAnalytics).values({
      oxyUserId: user,
      conversationId: id,
      requestedModelId: 'auto',
      createdAt: new Date(SINCE.getTime() + i * 1000),
    } as never);
  }
  for (let i = 0; i < stored; i += 1) {
    await db.insert(messages).values([
      {
        oxyUserId: user,
        conversationId: id,
        clientMessageId: `u${i}`,
        role: 'user',
        content: 'q',
        seq: i * 2,
        createdAt: firstStored,
      },
      {
        oxyUserId: user,
        conversationId: id,
        clientMessageId: `a${i}`,
        role: 'assistant',
        content: 'a',
        seq: i * 2 + 1,
        createdAt: firstStored,
      },
    ] as never);
  }
  return id;
}

describe('the history-wipe report (read-only)', () => {
  it('names a conversation whose stored questions are fewer than its recorded turns, and leaves a whole one out', async () => {
    const user = `person-${randomUUID()}`;
    const wiped = await conversation(
      user,
      new Date('2026-11-20T00:00:00Z'),
      5,
      1,
      new Date('2026-12-17T10:00:00Z'),
    );
    const whole = await conversation(
      user,
      new Date('2026-12-05T00:00:00Z'),
      3,
      3,
      new Date('2026-12-05T00:00:00Z'),
    );
    const report = await historyWipeReport(db, SINCE);
    const named = report.conversations.filter((row) => row.oxyUserId === user);
    expect(named.map((row) => row.conversationId)).toEqual([wiped]);
    expect(named[0]).toMatchObject({
      turns: 5,
      storedUser: 1,
      missing: 4,
      rewrittenAfterCreation: true,
    });
    expect(named.some((row) => row.conversationId === whole)).toBe(false);
  });
});
