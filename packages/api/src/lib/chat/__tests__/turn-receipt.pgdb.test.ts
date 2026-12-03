import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { setUpTestDatabase, type TestDatabaseHandle } from '../../../db/testDatabase';
import { turnControlRepository, type TurnIdentity } from '../../../db/chat/turnControlRepository';
import { CommandKeyReuseError } from '../../../db/coordination/commandReceiptRepository';
import { commandReceipts } from '../../../db/schema/command-receipts';
import { chatTurnControls } from '../../../db/schema/chat-turn-controls';
import { admitChatTurn, answerReplayedTurn } from '../turn-receipt';

/**
 * Starting a chat turn twice with the same client id claims it once, and tells the second request
 * what the first started.
 */

let db: ApiDatabase;
let database: TestDatabaseHandle;

beforeAll(async () => {
  database = await setUpTestDatabase();
  const connected = connectPostgres(database.databaseUrl);
  if (!connected) throw new Error("could not connect to this file's throwaway database");
  db = connected;
}, 120_000);

afterEach(async () => {
  await db.execute(sql`truncate ${commandReceipts}, ${chatTurnControls}`);
});

afterAll(async () => {
  await closePostgres();
  await database.drop();
});

const TURN = '3f2b8c1e-6a4d-4e0b-9a57-0c1d2e3f4a5b';
const identity = (overrides: Partial<TurnIdentity> = {}): TurnIdentity => ({
  id: TURN,
  authorityKey: 'authority-1',
  conversationId: 'conv-1',
  ...overrides,
});

const request = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  ({
    body,
    header: (name: string) => headers[name.toLowerCase()],
  }) as unknown as Request;

const BODY = { turnId: TURN, conversationId: 'conv-1', assistantMessageId: 'msg-1', messages: [] };
const repository = () => turnControlRepository(db);

describe('admitting a chat turn', () => {
  it('claims the turn and records a receipt on the first request', async () => {
    const admission = await admitChatTurn(request(BODY), repository(), identity(), 'req-1');

    expect(admission).toEqual({ replayed: false });
    expect(await db.select().from(chatTurnControls)).toHaveLength(1);
    const [receipt] = await db.select().from(commandReceipts);
    expect(receipt).toMatchObject({
      scope: 'turn:authority-1',
      commandId: TURN,
      kind: 'chat.turn',
      status: 'accepted',
      result: {
        turnId: TURN,
        conversationId: 'conv-1',
        assistantMessageId: 'msg-1',
        requestId: 'req-1',
      },
    });
  });

  it('answers a retry with the original result and does not claim again', async () => {
    const store = repository();
    await admitChatTurn(request(BODY), store, identity(), 'req-1');
    const claim = vi.spyOn(store, 'claim');

    const retry = await admitChatTurn(request(BODY), store, identity(), 'req-2');

    expect(retry.replayed).toBe(true);
    expect(retry).toMatchObject({
      answer: {
        object: 'chat.turn.receipt',
        id: TURN,
        status: 'accepted',
        turn: {
          state: 'running',
          conversation_id: 'conv-1',
          assistant_message_id: 'msg-1',
          // The FIRST request's id: the retry is told what was started, not what it is.
          request_id: 'req-1',
        },
      },
    });
    expect(claim).not.toHaveBeenCalled();
    expect(await db.select().from(commandReceipts)).toHaveLength(1);
  });

  it('starts it once when the same request arrives on several instances at once', async () => {
    const admissions = await Promise.all(
      ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((requestId) =>
        admitChatTurn(request(BODY), repository(), identity(), requestId),
      ),
    );

    expect(admissions.filter((a) => !a.replayed)).toHaveLength(1);
    expect(admissions.filter((a) => a.replayed)).toHaveLength(5);
    expect(await db.select().from(chatTurnControls)).toHaveLength(1);
    expect(await db.select().from(commandReceipts)).toHaveLength(1);
  });

  it('reports the turn as it is now, not as it was when the receipt was written', async () => {
    await admitChatTurn(request(BODY), repository(), identity(), 'req-1');
    await repository().beginFinish(identity(), 'req-1');
    await repository().finish(identity(), 'req-1', true);

    const retry = await admitChatTurn(request(BODY), repository(), identity(), 'req-2');
    expect(retry).toMatchObject({ replayed: true, answer: { turn: { state: 'completed' } } });
  });

  it('refuses a different request that reuses the id', async () => {
    await admitChatTurn(request(BODY), repository(), identity(), 'req-1');
    await expect(
      admitChatTurn(
        request({ ...BODY, messages: [{ role: 'user' }] }),
        repository(),
        identity(),
        'r2',
      ),
    ).rejects.toBeInstanceOf(CommandKeyReuseError);
  });

  it('takes the Idempotency-Key header as the command id when the client sends one', async () => {
    const headers = { 'idempotency-key': 'action-0001-abcdef' };
    await admitChatTurn(request(BODY, headers), repository(), identity(), 'req-1');

    const [receipt] = await db.select().from(commandReceipts);
    expect(receipt?.commandId).toBe('action-0001-abcdef');
    const retry = await admitChatTurn(request(BODY, headers), repository(), identity(), 'req-2');
    expect(retry.replayed).toBe(true);
  });

  it('refuses a malformed Idempotency-Key rather than ignoring it', async () => {
    await expect(
      admitChatTurn(
        request(BODY, { 'idempotency-key': 'no spaces allowed' }),
        repository(),
        identity(),
        'r1',
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(await db.select().from(chatTurnControls)).toHaveLength(0);
  });
});

describe('a turn the store refuses', () => {
  it('records the refusal, so a retry is refused the same way without asking again', async () => {
    // An early Stop arrived before the turn did.
    await repository().cancel(identity());

    await expect(
      admitChatTurn(request(BODY), repository(), identity(), 'req-1'),
    ).rejects.toMatchObject({ code: 'turn_cancelled' });
    const [receipt] = await db.select().from(commandReceipts);
    expect(receipt).toMatchObject({ status: 'rejected', result: { code: 'turn_cancelled' } });

    const retry = await admitChatTurn(request(BODY), repository(), identity(), 'req-2');
    expect(retry).toMatchObject({
      replayed: true,
      answer: { status: 'rejected', code: 'turn_cancelled' },
    });
  });

  it('leaves no receipt when the store itself is unavailable', async () => {
    const broken = {
      ...repository(),
      claim: async () => {
        throw new Error('connection lost');
      },
    } as unknown as ReturnType<typeof turnControlRepository>;

    await expect(admitChatTurn(request(BODY), broken, identity(), 'req-1')).rejects.toThrow(
      'connection lost',
    );
    expect(await db.select().from(commandReceipts)).toHaveLength(0);
    // And so a retry is a first attempt again.
    expect(await admitChatTurn(request(BODY), repository(), identity(), 'req-2')).toEqual({
      replayed: false,
    });
  });
});

describe('answering a duplicate', () => {
  const response = () => {
    const res = {
      headers: {} as Record<string, string>,
      statusCode: 0,
      body: undefined as unknown,
      setHeader(name: string, value: string) {
        res.headers[name] = value;
        return res;
      },
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json(body: unknown) {
        res.body = body;
        return res;
      },
    };
    return res;
  };

  it('is a 200 receipt marked as a replay for an accepted turn', async () => {
    await admitChatTurn(request(BODY), repository(), identity(), 'req-1');
    const retry = await admitChatTurn(request(BODY), repository(), identity(), 'req-2');
    if (!retry.replayed) throw new Error('expected a replay');

    const res = response();
    answerReplayedTurn(res as unknown as Response, retry.answer);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Idempotency-Replayed']).toBe('true');
    expect(res.body).toMatchObject({ object: 'chat.turn.receipt', replayed: true });
  });

  it('is the same 409 the first request got for a refused turn', async () => {
    await repository().cancel(identity());
    await admitChatTurn(request(BODY), repository(), identity(), 'req-1').catch(() => undefined);
    const retry = await admitChatTurn(request(BODY), repository(), identity(), 'req-2');
    if (!retry.replayed) throw new Error('expected a replay');

    const res = response();
    answerReplayedTurn(res as unknown as Response, retry.answer);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'turn_cancelled' } });
  });
});
