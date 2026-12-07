/**
 * The LiveKit SIP provider against a real database (trunks, numbers and countries are data) and a
 * fake LiveKit: rooms, the SIP client and the gemie's link to the room. What is asserted is what
 * LiveKit is asked for, who can be in the room, and how a call's outcome becomes a call state.
 */

import { randomUUID } from 'node:crypto';
import { eq, inArray, like } from 'drizzle-orm';
import { SipCallError } from 'livekit-server-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { closePostgres, connectPostgres, getDb } = await import('../../../db/index.js');
const { calls, callCountries, gemieCallNumbers, sipTrunks, sipDispatchRules } = await import(
  '../../../db/schema/calls.js'
);
const { livekitCallProvider } = await import('../providers/livekit/provider.js');
const { setLiveKitDepsForTests } = await import('../providers/livekit/deps.js');
const { gemieToken } = await import('../providers/livekit/link.js');
const { sweepInboundRooms } = await import('../providers/livekit/inbound-rooms.js');
const { setLiveKitConfigForTests } = await import('../providers/livekit/config.js');

import type { RoomLink, PeerGone } from '../providers/livekit/link.js';

const CONFIG = {
  httpUrl: 'https://lk.test',
  wsUrl: 'wss://lk.test',
  apiKey: 'key',
  apiSecret: 'secret-secret-secret-secret-secret',
};

const until = async (what: string, check: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
};

/** A fake LiveKit: what it was asked, and what it answers. */
function world() {
  const rooms = new Map<string, { name: string; creationTime: number }>();
  const created: Array<{ name: string; maxParticipants: number }> = [];
  const deleted: string[] = [];
  const dials: Array<{
    trunkId: string;
    number: string;
    room: string;
    from?: string;
    ring?: number;
  }> = [];
  const dialFailures: unknown[] = [];
  const participants = new Map<
    string,
    Array<{ identity: string; kind: number; attributes: Record<string, string> }>
  >();
  const links: FakeLink[] = [];

  class FakeLink implements RoomLink {
    audio: Array<(pcm: Uint8Array) => void> = [];
    gone: Array<(why: PeerGone) => void> = [];
    sent: Uint8Array[] = [];
    cleared = 0;
    closed = false;
    answered = true;
    async waitForAnswer() {
      if (!this.answered) throw new Error('not answered');
    }
    onPeerAudio(listener: (pcm: Uint8Array) => void) {
      this.audio.push(listener);
    }
    sendAudio(pcm: Uint8Array) {
      this.sent.push(pcm);
    }
    clearOutput() {
      this.cleared++;
    }
    onPeerGone(listener: (why: PeerGone) => void) {
      this.gone.push(listener);
    }
    async close() {
      this.closed = true;
    }
  }

  const voices: Array<ReturnType<typeof fakeVoice>> = [];
  function fakeVoice() {
    let finish: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      finish = resolve;
    });
    return {
      attach: vi.fn(),
      open: vi.fn(async () => undefined),
      ended,
      end: vi.fn(async (..._args: unknown[]) => finish()),
      onClientAudio: vi.fn(),
      onPlaybackInterrupted: vi.fn(),
    };
  }

  const voiceOptions: unknown[] = [];
  setLiveKitDepsForTests({
    config: () => CONFIG,
    rooms: () => ({
      createRoom: async (options) => {
        created.push({ name: options.name, maxParticipants: options.maxParticipants });
        rooms.set(options.name, {
          name: options.name,
          creationTime: Math.floor(Date.now() / 1000),
        });
      },
      deleteRoom: async (name) => {
        deleted.push(name);
        rooms.delete(name);
      },
      removeParticipant: async () => undefined,
      listRooms: async (names) =>
        [...rooms.values()].filter((room) => !names || names.includes(room.name)),
      listParticipants: async (room) => participants.get(room) ?? [],
    }),
    sip: () => ({
      createSipParticipant: async (trunkId, number, room, options) => {
        dials.push({
          trunkId,
          number,
          room,
          from: options.fromNumber,
          ring: options.ringingTimeout,
        });
        const failure = dialFailures.shift();
        if (failure) throw failure;
        return {};
      },
    }),
    connect: async () => {
      const link = new FakeLink();
      links.push(link);
      return link;
    },
    voiceCall: ((_call: unknown, options: unknown) => {
      voiceOptions.push(options);
      const voice = fakeVoice();
      voices.push(voice);
      return { voice, start: { conversationId: 'c', voice: 'female', locale: 'en-US' } };
    }) as never,
  });
  return {
    rooms,
    created,
    deleted,
    dials,
    dialFailures,
    participants,
    links,
    voices,
    voiceOptions,
  };
}

let lk: ReturnType<typeof world>;
const trunkIds: string[] = [];
const agentIds: string[] = [];

async function trunk(overrides: Partial<typeof sipTrunks.$inferInsert> = {}) {
  const livekitTrunkId = `ST_${randomUUID()}`;
  trunkIds.push(livekitTrunkId);
  await getDb()
    .insert(sipTrunks)
    .values({
      carrier: 'telnyx',
      direction: 'outbound',
      livekitTrunkId,
      countries: ['ES'],
      numbers: ['+34911000000'],
      enabled: true,
      carrierUsdPerMinute: 0.01,
      notes: 'test:livekit.pgdb',
      ...overrides,
    });
  return livekitTrunkId;
}

/** An approved phone call that is ringing, as `approvePhoneCall` leaves it. */
async function ringingCall(overrides: Partial<typeof calls.$inferInsert> = {}) {
  const id = `call_${randomUUID()}`;
  const [row] = await getDb()
    .insert(calls)
    .values({
      id,
      agentId: 'agent-1',
      oxyUserId: `person-${randomUUID()}`,
      channel: 'phone',
      direction: 'outbound',
      status: 'ringing',
      toNumber: '+34612345678',
      fromNumber: '+34911000000',
      provider: 'livekit',
      language: 'es-ES',
      usdPerMinute: 0.01,
      ...overrides,
    })
    .returning();
  return row!;
}

beforeAll(() => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
});

beforeEach(async () => {
  await getDb().delete(sipTrunks).where(like(sipTrunks.notes, 'test:livekit.pgdb%'));
  await getDb().delete(sipDispatchRules).where(like(sipDispatchRules.notes, 'test:livekit.pgdb%'));
  lk = world();
});

afterAll(async () => {
  setLiveKitDepsForTests(undefined);
  setLiveKitConfigForTests(undefined);
  await getDb().delete(sipTrunks).where(like(sipTrunks.notes, 'test:livekit.pgdb%'));
  await getDb().delete(sipDispatchRules).where(like(sipDispatchRules.notes, 'test:livekit.pgdb%'));
  if (agentIds.length)
    await getDb().delete(gemieCallNumbers).where(inArray(gemieCallNumbers.agentId, agentIds));
  await closePostgres();
});

describe('availability and routing', () => {
  it('is not configured without the project’s credentials, and without a trunk', async () => {
    setLiveKitDepsForTests({ config: () => null });
    expect(await livekitCallProvider.availability()).toBe('not_configured');
    lk = world();
    expect(await livekitCallProvider.availability()).toBe('not_configured');
    await trunk({ enabled: false });
    expect(await livekitCallProvider.availability()).toBe('not_configured');
    await trunk();
    expect(await livekitCallProvider.availability()).toBe('available');
  });

  it('fails cleanly, as not_configured, when no trunk serves the destination', async () => {
    await trunk({ countries: ['US'] });
    await expect(
      livekitCallProvider.placeOutbound({
        callId: 'call_x',
        to: '+34612345678',
        from: '+34911000000',
        ringSeconds: 30,
        maxSeconds: 600,
      }),
    ).rejects.toMatchObject({ code: 'not_configured' });
    expect(lk.created).toEqual([]);
  });

  it('prices a minute from the trunk that would carry it', async () => {
    await trunk({ countries: ['ES'], carrierUsdPerMinute: 0.02, priority: 5 });
    await trunk({ countries: [], carrierUsdPerMinute: 0.5, priority: 50 });
    expect(await livekitCallProvider.estimateCostPerMinute('+34612345678', '+1')).toBe(0.02);
    expect(await livekitCallProvider.estimateCostPerMinute('+14155550123', '+1')).toBe(0.5);
  });

  it('meters by the second at the carrier’s price', () => {
    expect(
      livekitCallProvider.meter({ durationSeconds: 90, providerUsdPerMinute: 0.06 }),
    ).toMatchObject({
      billableSeconds: 90,
      providerCostUsd: expect.closeTo(0.09, 10),
    });
    expect(livekitCallProvider.meter({ durationSeconds: 3, providerUsdPerMinute: null })).toEqual({
      billableSeconds: 3,
      providerCostUsd: null,
    });
  });
});

describe('an outbound call', () => {
  it('puts the gemie in a two-person room, dials the callee into it, and speaks once answered', async () => {
    const id = await trunk();
    const call = await ringingCall();
    const placed = await livekitCallProvider.placeOutbound({
      callId: call.id,
      to: call.toNumber!,
      from: call.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    expect(placed.providerCallId).toBe(`gemie-call-${call.id.replace(/^call_/, '')}`);
    // The gemie and the one telephone participant: nobody else can join.
    expect(lk.created).toEqual([{ name: placed.providerCallId, maxParticipants: 2 }]);
    await until('the voice session opens', () => lk.voices[0]?.open.mock.calls.length === 1);
    expect(lk.dials).toEqual([
      {
        trunkId: id,
        number: '+34612345678',
        room: placed.providerCallId,
        from: '+34911000000',
        ring: 30,
      },
    ]);
    // The same voice session as everywhere else, on the room's PCM16 audio.
    expect(lk.voiceOptions[0]).toMatchObject({ audio: 'pcm16_24khz' });
  });

  it('does not speak into a ringing phone: the gemie waits for the answer', async () => {
    await trunk();
    const call = await ringingCall();
    lk.dialFailures.push(
      new SipCallError('x', 'busy', 486, 'unavailable', { sip_status_code: '486' }),
    );
    await livekitCallProvider.placeOutbound({
      callId: call.id,
      to: call.toNumber!,
      from: call.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    await until('the call to end', async () => {
      const [row] = await getDb().select().from(calls).where(eq(calls.id, call.id));
      return row?.status === 'declined';
    });
    expect(lk.voices).toHaveLength(0);
    const [row] = await getDb().select().from(calls).where(eq(calls.id, call.id));
    expect(row).toMatchObject({ status: 'declined', endReason: 'busy' });
    expect(lk.deleted).toContain(`gemie-call-${call.id.replace(/^call_/, '')}`);
  });

  it.each([
    [480, 'missed', 'missed'],
    [408, 'missed', 'missed'],
    [404, 'failed', 'error'],
  ] as const)('reads SIP %s as %s', async (code, status, reason) => {
    await trunk();
    const call = await ringingCall();
    lk.dialFailures.push(
      new SipCallError('x', 'no', code, 'unavailable', { sip_status_code: String(code) }),
    );
    await livekitCallProvider.placeOutbound({
      callId: call.id,
      to: call.toNumber!,
      from: call.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    await until('the call to end', async () => {
      const [row] = await getDb().select().from(calls).where(eq(calls.id, call.id));
      return row?.status === status;
    });
    const [row] = await getDb().select().from(calls).where(eq(calls.id, call.id));
    expect(row?.endReason).toBe(reason);
  });

  it('tries the next trunk only when the first is down, never when the callee is busy', async () => {
    const first = await trunk({ priority: 1 });
    const second = await trunk({ priority: 2 });
    const call = await ringingCall();
    lk.dialFailures.push(
      new SipCallError('x', 'down', 503, 'unavailable', { sip_status_code: '503' }),
    );
    await livekitCallProvider.placeOutbound({
      callId: call.id,
      to: call.toNumber!,
      from: call.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    await until('the voice session', () => lk.voices[0]?.open.mock.calls.length === 1);
    expect(lk.dials.map((dial) => dial.trunkId)).toEqual([first, second]);

    lk = world();
    const busy = await ringingCall();
    lk.dialFailures.push(
      new SipCallError('x', 'busy', 486, 'unavailable', { sip_status_code: '486' }),
    );
    await livekitCallProvider.placeOutbound({
      callId: busy.id,
      to: busy.toNumber!,
      from: busy.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    await until('the call to end', async () => lk.deleted.length === 1);
    expect(lk.dials).toHaveLength(1);
  });

  it('ends the call when somebody who is not the telephone participant joins', async () => {
    await trunk();
    const call = await ringingCall();
    await livekitCallProvider.placeOutbound({
      callId: call.id,
      to: call.toNumber!,
      from: call.fromNumber!,
      ringSeconds: 30,
      maxSeconds: 600,
    });
    await until('the voice session', () => lk.voices[0]?.open.mock.calls.length === 1);
    for (const gone of lk.links[0]!.gone) gone('intruder');
    expect(lk.voices[0]!.end).toHaveBeenCalledWith('hangup', undefined, 'error');
  });

  it('hangs up by taking the room down, which takes the line with it', async () => {
    await livekitCallProvider.hangup('gemie-call-abc');
    expect(lk.deleted).toEqual(['gemie-call-abc']);
  });

  it('reports a call whose room is gone as ended, from what the row says', async () => {
    const answeredAt = new Date(Date.now() - 90_000);
    const report = await livekitCallProvider.fetchReport('gemie-call-gone', {
      providerUsdPerMinute: 0.06,
      answeredAt,
      endedAt: new Date(answeredAt.getTime() + 60_000),
    });
    expect(report).toMatchObject({
      state: 'ended',
      outcome: 'completed',
      usage: { billableSeconds: 60, providerCostUsd: expect.closeTo(0.06, 10) },
    });
    lk.rooms.set('gemie-call-live', { name: 'gemie-call-live', creationTime: 1 });
    expect(
      await livekitCallProvider.fetchReport('gemie-call-live', {
        providerUsdPerMinute: null,
        answeredAt: null,
        endedAt: null,
      }),
    ).toEqual({ state: 'in_progress' });
  });
});

describe('the gemie’s token', () => {
  it('joins this room to talk and listen, and administers nothing', async () => {
    const jwt = await gemieToken({
      config: CONFIG,
      roomName: 'gemie-call-1',
      identity: 'gemie-call_1',
      removeParticipant: async () => undefined,
    });
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
    expect(claims.video).toEqual({
      room: 'gemie-call-1',
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    expect(claims.sub).toBe('gemie-call_1');
  });
});

describe('an inbound call', () => {
  const number = `+1415555${String(1000 + Math.floor(Math.random() * 8999))}`;

  it('turns away a call to a number that is no gemie’s, and takes its room down', async () => {
    const decision = await livekitCallProvider.handleInbound({
      callerNumber: '+14155550123',
      calledNumber: '+14155559999',
      providerCallId: 'gemie-in-1',
    });
    expect(decision).toEqual({ accept: false, reason: 'unknown_number' });
    expect(lk.deleted).toEqual(['gemie-in-1']);
    expect(lk.links).toHaveLength(0);
  });

  it('is not answered while the number’s country is switched off', async () => {
    await getDb()
      .insert(gemieCallNumbers)
      .values({ agentId: `agent-${randomUUID()}`, phoneNumber: number, providerSid: 'x' })
      .onConflictDoNothing();
    await getDb()
      .insert(callCountries)
      .values({ country: 'US', pstnEnabled: false })
      .onConflictDoUpdate({ target: callCountries.country, set: { pstnEnabled: false } });
    const decision = await livekitCallProvider.handleInbound({
      callerNumber: '+14155550123',
      calledNumber: number,
      providerCallId: 'gemie-in-2',
    });
    expect(decision).toEqual({ accept: false, reason: 'not_enabled' });
    expect(lk.deleted).toContain('gemie-in-2');
  });

  it('sweeps rooms of the dispatch rule it was not told about, and ignores everything else', async () => {
    await getDb()
      .insert(sipDispatchRules)
      .values({
        livekitDispatchRuleId: `SDR_${randomUUID()}`,
        roomPrefix: 'gemie-in-',
        enabled: true,
      });
    lk.rooms.set('mention-room', {
      name: 'mention-room',
      creationTime: Math.floor(Date.now() / 1000),
    });
    lk.rooms.set('gemie-in-old', { name: 'gemie-in-old', creationTime: 1 });
    lk.rooms.set('gemie-in-new', {
      name: 'gemie-in-new',
      creationTime: Math.floor(Date.now() / 1000),
    });
    lk.participants.set('gemie-in-new', [
      {
        identity: 'sip_1',
        kind: 3,
        attributes: { 'sip.phoneNumber': '+14155550123', 'sip.trunkPhoneNumber': '+14155559998' },
      },
    ]);
    await sweepInboundRooms();
    // Not a gemie's number: the call's room is taken down; the other rooms are never touched.
    expect(lk.deleted).toEqual(['gemie-in-new']);
  });
});
