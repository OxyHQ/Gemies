/**
 * A gemie's calls against a real database (docs/calls-api.md): the states a call may take, that
 * only the call's own person can see or touch it, expiry, limits, what goes when its conversation
 * or gemie goes, and the `calls` tool over all of it.
 */

import { ALIA_GEMIE_ID } from '../../domain/alia-gemie';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq, sql } from 'drizzle-orm';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { aliaGemie, personaGemie } from '../../__tests__/support/gemies.js';

const H = vi.hoisted(() => ({ voiceMode: true }));

// Stands in for the session check: the `x-person` header names who the session is.
vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: any, res: any, next: () => void) => {
    const user = req.header('x-person');
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { id: user };
    next();
  },
}));

vi.mock('../../lib/plan-access.js', async (original) => ({
  ...(await original<typeof import('../../lib/plan-access.js')>()),
  getUserEntitlements: vi.fn(async () => ({ features: { 'voice-mode': H.voiceMode } })),
}));

const { closePostgres, connectPostgres, getDb } = await import('../../db/index.js');
const repository = await import('../../db/calls/callRepository.js');
const { deleteAgent } = await import('../../db/agents/agentRepository.js');
const { calls, callTranscriptEntries, gemieCallNumbers } = await import('../../db/schema/calls.js');
const { accountEvents } = await import('../../db/schema/realtime.js');
const { notifications } = await import('../../db/schema/notifications.js');
const service = await import('../../lib/calls/service.js');
const { sweepCalls } = await import('../../lib/calls/sweep.js');
const { buildCallsTool } = await import('../../lib/calls/calls-tool.js');
const callsRouter = (await import('../calls.js')).default;

let server: http.Server;
let base: string;

beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const app = express();
  app.use(express.json());
  app.use('/calls', callsRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

beforeEach(() => {
  H.voiceMode = true;
});

const person = () => `calls-person-${randomUUID()}`;

const place = (oxyUserId: string, agent = aliaGemie()) =>
  service.placeCall({ oxyUserId, agent, channel: 'app', purpose: 'Your flight moved' });

const answer = (call: Awaited<ReturnType<typeof place>>, overrides: object = {}) =>
  service.answerCall({
    id: call.id,
    oxyUserId: call.oxyUserId,
    agentId: call.agentId,
    conversationId: call.conversationId!,
    voiceCallId: `vc_${randomUUID()}`,
    ...overrides,
  });

async function request(who: string | null, method: 'GET' | 'POST', path: string) {
  const response = await fetch(`${base}/calls${path}`, {
    method,
    headers: who ? { 'x-person': who } : {},
  });
  return { status: response.status, body: (await response.json()) as any };
}

/** Move a call's clock into the past, as if the time had gone by. */
const age = (id: string, set: Record<string, unknown>) =>
  getDb().update(calls).set(set).where(eq(calls.id, id));

describe('placing a call', () => {
  it('rings: a row, a conversation and a durable `call` frame', async () => {
    const user = person();
    const call = await place(user);
    expect(call).toMatchObject({
      status: 'ringing',
      channel: 'app',
      direction: 'outbound',
      purpose: 'Your flight moved',
    });
    expect(call.conversationId).toBeTruthy();
    expect(call.ringExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    const events = await getDb()
      .select()
      .from(accountEvents)
      .where(and(eq(accountEvents.oxyUserId, user), eq(accountEvents.type, 'call')));
    expect(events.map((event) => event.data)).toMatchObject([
      { event: 'call.ringing', call: { id: call.id, status: 'ringing', agentId: ALIA_GEMIE_ID } },
    ]);
  });

  it('allows one live call per person', async () => {
    const user = person();
    await place(user);
    await expect(place(user, personaGemie())).rejects.toMatchObject({ code: 'call_in_progress' });
  });

  it('refuses somebody whose plan has no voice calls, ringing nothing', async () => {
    H.voiceMode = false;
    const user = person();
    await expect(place(user)).rejects.toMatchObject({ code: 'voice_plan_required' });
    expect(await service.personCalls(user)).toEqual([]);
  });

  it('limits how often one gemie may ring one person', async () => {
    const user = person();
    for (let index = 0; index < 3; index++) await service.declineCall(user, (await place(user)).id);
    await expect(place(user)).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('has no phone or own-number calls where no provider is configured', async () => {
    for (const channel of ['phone', 'own_number'] as const)
      await expect(
        service.placeCall({ oxyUserId: person(), agent: aliaGemie(), channel, purpose: 'x' }),
      ).rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('the states of a call', () => {
  it('is answered once, only by its person, with its gemie, in its conversation', async () => {
    const call = await place(person());
    expect(await answer(call, { oxyUserId: person() })).toBeNull();
    expect(await answer(call, { agentId: 'another-gemie' })).toBeNull();
    expect(await answer(call, { conversationId: 'another-conversation' })).toBeNull();
    expect(await answer(call)).toMatchObject({ status: 'active' });
    expect(await answer(call)).toBeNull();
  });

  it('ends once, whoever says so first', async () => {
    const call = await place(person());
    await answer(call);
    await service.finishCall(call.id, 'ended', 'conversation_ended');
    await service.finishCall(call.id, 'failed', 'error');
    expect(await service.ownCall(call.oxyUserId, call.id)).toMatchObject({
      status: 'ended',
      endReason: 'conversation_ended',
    });
  });

  it('is missed after ringing out, cannot then be answered, and leaves a notification', async () => {
    const call = await place(person());
    await age(call.id, { ringExpiresAt: sql`now() - interval '1 second'` });
    expect(await answer(call)).toBeNull();
    await sweepCalls();
    expect(await service.ownCall(call.oxyUserId, call.id)).toMatchObject({
      status: 'missed',
      endReason: 'missed',
    });
    const notices = await getDb()
      .select()
      .from(notifications)
      .where(eq(notifications.oxyUserId, call.oxyUserId));
    expect(notices).toMatchObject([{ type: 'gemie_call', data: { callId: call.id } }]);
  });

  it('fails an answered call whose voice session is gone, and no sooner', async () => {
    const call = await place(person());
    await answer(call);
    await sweepCalls();
    expect(await service.ownCall(call.oxyUserId, call.id)).toMatchObject({ status: 'active' });
    await age(call.id, { answeredAt: sql`now() - interval '2 minutes'` });
    await sweepCalls();
    expect(await service.ownCall(call.oxyUserId, call.id)).toMatchObject({
      status: 'failed',
      endReason: 'error',
    });
  });
});

describe('/calls', () => {
  it('shows a call to its person and to nobody else', async () => {
    const owner = person();
    const stranger = person();
    const call = await place(owner);
    for (const [method, path] of [
      ['GET', `/${call.id}`],
      ['GET', `/${call.id}/transcript`],
      ['POST', `/${call.id}/decline`],
      ['POST', `/${call.id}/hangup`],
    ] as const) {
      const refused = await request(stranger, method, path);
      expect([refused.status, refused.body.error.code]).toEqual([404, 'not_found']);
      expect((await request(null, method, path)).status).toBe(401);
    }
    expect((await request(stranger, 'GET', '?live=true')).body.calls).toEqual([]);
    expect(await service.ownCall(owner, call.id)).toMatchObject({ status: 'ringing' });
    expect((await request(owner, 'GET', '?live=true')).body.calls).toMatchObject([{ id: call.id }]);
  });

  it('declines a ringing call once', async () => {
    const owner = person();
    const call = await place(owner);
    expect(await request(owner, 'POST', `/${call.id}/decline`)).toMatchObject({
      status: 200,
      body: { call: { status: 'declined', endReason: 'declined' } },
    });
    expect(await request(owner, 'POST', `/${call.id}/decline`)).toMatchObject({
      status: 409,
      body: { error: { code: 'not_ringing' } },
    });
    expect(await request(owner, 'POST', `/${call.id}/hangup`)).toMatchObject({
      status: 409,
      body: { error: { code: 'not_live' } },
    });
  });

  it('returns what was said, in order, and forgets it with the conversation', async () => {
    const owner = person();
    const call = await place(owner);
    await service.recordCallTranscript(call.id, [
      { id: 'm1', speaker: 'gemie', text: 'Hi.' },
      { id: 'm2', speaker: 'user', text: 'Hello.' },
    ]);
    // A retried write adds nothing.
    await service.recordCallTranscript(call.id, [{ id: 'm2', speaker: 'user', text: 'Hello.' }]);
    await service.recordCallTranscript(call.id, [{ id: 'm3', speaker: 'gemie', text: 'Bye.' }]);
    const read = await request(owner, 'GET', `/${call.id}/transcript`);
    expect(read.body.entries.map((entry: { text: string }) => entry.text)).toEqual([
      'Hi.',
      'Hello.',
      'Bye.',
    ]);
    await repository.deleteConversationCallTranscripts(getDb(), owner, call.conversationId!);
    expect((await request(owner, 'GET', `/${call.id}/transcript`)).body.entries).toEqual([]);
  });

  it('gives a gemie one number of its own, and a number one gemie', async () => {
    const give = (agentId: string, phoneNumber: string) =>
      getDb().insert(gemieCallNumbers).values({ agentId, phoneNumber, providerSid: 'PN_1' });
    const agentId = `gemie-${randomUUID()}`;
    await give(agentId, '+34911000001');
    await expect(give(agentId, '+34911000002')).rejects.toThrow();
    await expect(give(`gemie-${randomUUID()}`, '+34911000001')).rejects.toThrow();
    await deleteAgent(getDb(), agentId);
    expect(
      await getDb().select().from(gemieCallNumbers).where(eq(gemieCallNumbers.agentId, agentId)),
    ).toEqual([]);
  });

  it('forgets a gemie’s calls with the gemie', async () => {
    const owner = person();
    const agent = { ...personaGemie(), _id: `gemie-${randomUUID()}` };
    const call = await place(owner, agent);
    await service.recordCallTranscript(call.id, [{ id: 'm1', speaker: 'gemie', text: 'Hi.' }]);
    await deleteAgent(getDb(), agent._id);
    expect(await service.personCalls(owner)).toEqual([]);
    expect(
      await getDb()
        .select()
        .from(callTranscriptEntries)
        .where(eq(callTranscriptEntries.callId, call.id)),
    ).toEqual([]);
  });
});

describe('the calls tool', () => {
  const run = (tool: ReturnType<typeof buildCallsTool>, input: object) =>
    tool.execute!(input as never, { toolCallId: 't', messages: [] }) as Promise<string>;

  it('calls, reports, cancels and reads, over its own calls only', async () => {
    const oxyUserId = person();
    const tool = buildCallsTool({ oxyUserId, agent: aliaGemie() });
    const other = buildCallsTool({ oxyUserId, agent: personaGemie() });

    expect(await run(tool, { action: 'call' })).toMatch(/^Error \(invalid_request\)/);
    expect(await run(tool, { action: 'call', purpose: 'Flight moved' })).toContain('ringing');
    const [call] = await service.personCalls(oxyUserId);

    expect(await run(tool, { action: 'status' })).toContain(`${call!.id}: app call, ringing`);
    expect(await run(other, { action: 'status' })).toBe('You have not called them.');
    for (const action of ['status', 'hangup', 'transcript'] as const)
      expect(await run(other, { action, callId: call!.id })).toMatch(/^Error \(not_found\)/);

    expect(await run(tool, { action: 'hangup' })).toContain('ended (cancelled)');
    expect(await run(tool, { action: 'hangup' })).toMatch(/^Error \(not_live\)/);
    expect(await run(tool, { action: 'transcript' })).toMatch(/^Error \(not_found\)/);
  });

  it('inside a voice call, hangs that call up and refuses to ring them again', async () => {
    const hangUp = vi.fn();
    const tool = buildCallsTool({ oxyUserId: person(), agent: aliaGemie(), liveCall: { hangUp } });
    expect(await run(tool, { action: 'call', purpose: 'x' })).toMatch(
      /^Error \(call_in_progress\)/,
    );
    expect(await run(tool, { action: 'hangup' })).toContain('say it now');
    expect(hangUp).toHaveBeenCalledOnce();
  });

  it('says plainly why a phone call cannot be placed', async () => {
    const tool = buildCallsTool({ oxyUserId: person(), agent: aliaGemie() });
    expect(await run(tool, { action: 'call', channel: 'phone', purpose: 'x' })).toMatch(
      /^Error \(not_configured\)/,
    );
    expect(await run(tool, { action: 'call', channel: 'own_number', purpose: 'x' })).toMatch(
      /^Error \(not_configured\)/,
    );
  });
});
