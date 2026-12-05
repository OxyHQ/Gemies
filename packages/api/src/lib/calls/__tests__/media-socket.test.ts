import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { harness, START, until } = await import('../../voice/__tests__/support.js');
const { phoneMediaRoute } = await import('../twilio/media-socket.js');
const { createTwilioProvider, twilioSignature } = await import('../twilio/provider.js');
const { MEDIA_STREAM_PATH, mediaStreamUrl } = await import('../twilio/twiml.js');
const { phoneCallInstructions, phoneEnvironment } = await import('../phone-session.js');

/**
 * Twilio's media stream into the gemie's voice call (docs/calls-api.md): who may stream, µ-law
 * both ways, barge-in, and what hanging up on either side does.
 */

const provider = createTwilioProvider({
  accountSid: 'AC_test',
  authToken: 'secret',
  publicUrl: 'https://api.gemies.test',
});

const ROW = {
  id: 'call_1',
  channel: 'phone',
  status: 'ringing',
  providerCallSid: 'CA_1',
  oxyUserId: 'user-1',
  agentId: 'gemie-1',
  purpose: 'Move the booking',
};

/** The handshake signature Twilio would send. */
const SIGNED = twilioSignature('secret', mediaStreamUrl('https://api.gemies.test'), {});

let server: http.Server | null = null;
afterEach(async () => {
  const closing = server;
  server = null;
  if (!closing) return;
  closing.closeAllConnections();
  await new Promise((resolve) => closing.close(resolve));
});

/** Serve one route and open a socket to it with `signature`. */
async function handshake(
  route: ReturnType<typeof phoneMediaRoute>,
  signature: string | null = SIGNED,
) {
  server = http.createServer();
  server.on('upgrade', (request, socket, head) => route.handleUpgrade(request, socket, head));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const ws = new WebSocket(
    `ws://127.0.0.1:${(server.address() as AddressInfo).port}${MEDIA_STREAM_PATH}`,
    { headers: signature === null ? {} : { 'x-twilio-signature': signature } },
  );
  const answer = await new Promise<number | 'open'>((resolve) => {
    ws.once('open', () => resolve('open'));
    ws.once('unexpected-response', (_request, response) => resolve(response.statusCode!));
  });
  ws.on('error', () => undefined);
  return { ws, answer };
}

async function stream(row: object | null = ROW) {
  const h = harness({ limits: { hangupGraceMs: 10, goodbyeWaitMs: 200 } });
  const voiceCall = vi.fn(() => ({
    voice: h.call,
    start: { ...START, callId: 'call_1', audio: 'g711_ulaw' as const },
  }));
  const route = phoneMediaRoute({
    provider: () => provider,
    findCall: async () => row as never,
    voiceCall: voiceCall as never,
  });
  const { ws, answer } = await handshake(route);
  expect(answer).toBe('open');
  const received: Array<Record<string, any>> = [];
  let closed: number | null = null;
  ws.on('message', (data) => received.push(JSON.parse(data.toString())));
  ws.on('close', (code) => {
    closed = code;
  });
  const start = (overrides: { accountSid?: string; callSid?: string; token?: string } = {}) =>
    ws.send(
      JSON.stringify({
        event: 'start',
        streamSid: 'MZ_1',
        start: {
          accountSid: overrides.accountSid ?? 'AC_test',
          callSid: overrides.callSid ?? 'CA_1',
          customParameters: {
            callId: 'call_1',
            token: overrides.token ?? provider.mediaToken('call_1'),
          },
        },
      }),
    );
  return { h, ws, received, start, voiceCall, closed: () => closed };
}

describe('the handshake', () => {
  const route = () => phoneMediaRoute({ provider: () => provider });

  it.each([
    ['no signature', null],
    ['another signature', twilioSignature('other', mediaStreamUrl('https://api.gemies.test'), {})],
    [
      'a signature for another URL',
      twilioSignature('secret', 'wss://elsewhere.test/webhooks/twilio/media', {}),
    ],
  ])('is refused with %s', async (_label, signature) => {
    expect((await handshake(route(), signature)).answer).toBe(403);
  });

  it('is accepted with Twilio’s signature, the trailing slash included', async () => {
    const slashed = twilioSignature('secret', `${mediaStreamUrl('https://api.gemies.test')}/`, {});
    const { ws, answer } = await handshake(route(), slashed);
    expect(answer).toBe('open');
    ws.close();
  });

  it('is refused for everybody without Twilio credentials', async () => {
    expect((await handshake(phoneMediaRoute({ provider: () => null }))).answer).toBe(503);
  });

  it('listens beside the other callbacks, not on the public API', () => {
    expect(route().path).toBe('/webhooks/twilio/media');
  });
});

describe('who may stream a call', () => {
  it.each([
    ['a wrong token', { token: 'nope' }, ROW],
    ['another call’s token', { token: provider.mediaToken('call_2') }, ROW],
    ['another account', { accountSid: 'AC_other' }, ROW],
    ['another Twilio call', { callSid: 'CA_other' }, ROW],
    ['a call that is not ringing', {}, { ...ROW, status: 'active' }],
    ['an app call', {}, { ...ROW, channel: 'app' }],
    ['no such call', {}, null],
  ])('refuses %s', async (_label, overrides, row) => {
    const s = await stream(row);
    s.start(overrides);
    await until('closed', () => s.closed() !== null);
    expect(s.closed()).toBe(1008);
    expect(s.voiceCall).not.toHaveBeenCalled();
  });
});

describe('a phone call’s audio', () => {
  async function connected() {
    const s = await stream();
    s.start();
    await until('upstream', () => s.h.server.sessions.length === 1);
    await until('greeting', () => s.h.commands('response.create').length === 1);
    return s;
  }

  const speak = (s: Awaited<ReturnType<typeof connected>>, bytes: number) => {
    const session = s.h.session();
    session.emit({ type: 'response.created', responseId: 'r1' });
    session.emit({
      type: 'output_audio.delta',
      itemId: 'a1',
      responseId: 'r1',
      contentIndex: 0,
      format: 'g711_ulaw',
      data: Buffer.alloc(bytes, 0xff).toString('base64'),
    });
  };

  it('opens the voice session in µ-law and carries audio both ways', async () => {
    const s = await connected();
    const { open } = s.h.session();
    expect(open.config.inputAudioFormat).toBe('g711_ulaw');
    expect(open.config.outputAudioFormat).toBe('g711_ulaw');
    const before = s.h.session().commands.length;
    s.ws.send(
      JSON.stringify({
        event: 'media',
        media: { payload: Buffer.alloc(160, 0x7f).toString('base64') },
      }),
    );
    await until('appended', () => s.h.session().commands.length > before);
    speak(s, 800);
    await until('audio out', () => s.received.some((message) => message.event === 'media'));
    const media = s.received.find((message) => message.event === 'media')!;
    expect(media.streamSid).toBe('MZ_1');
    expect(Buffer.from(media.media.payload, 'base64')).toHaveLength(800);
    await s.h.call.end('hangup');
  });

  it('drops what Twilio has not played when the other end speaks over it', async () => {
    const s = await connected();
    speak(s, 8_000);
    await until('audio out', () => s.received.some((message) => message.event === 'media'));
    s.h.session().emit({ type: 'input_audio.speech_started', itemId: 'u1', audioStartMs: 0 });
    await until('cleared', () => s.received.some((message) => message.event === 'clear'));
    await until('truncated', () => s.h.commands('conversation.item.truncate').length === 1);
    await s.h.call.end('hangup');
  });

  it('ends the gemie’s session when the other end hangs up', async () => {
    const s = await connected();
    s.ws.close();
    await until('finished', () => s.h.gemieCalls.finish.mock.calls.length === 1);
    expect(s.h.gemieCalls.finish).toHaveBeenCalledWith('call_1', 'ended', 'remote_hangup');
  });

  it('closes the stream, which hangs the line up, when the gemie’s call ends', async () => {
    const s = await connected();
    await s.h.call.end('hangup', undefined, 'gemie_hangup');
    await until('closed', () => s.closed() !== null);
    expect(s.closed()).toBe(1000);
  });
});

describe('what the gemie has on a phone call', () => {
  it('says it is an AI, calling for the person, and keeps to the purpose', () => {
    const instructions = phoneCallInstructions({
      agentName: 'Pepe',
      person: 'Ana García',
      purpose: 'Move the booking to 9',
      language: 'es-ES',
    });
    expect(instructions).toContain('You are Pepe');
    // The first words are a rule of their own (`calls/disclosure.ts`), in the callee's language.
    expect(instructions).toContain('Before you say anything else, say exactly this');
    expect(instructions).toContain(
      'asistente de inteligencia artificial que llama de parte de Ana García',
    );
    expect(instructions).toContain('Esta llamada se transcribe');
    expect(instructions).toContain('Never claim or imply that you are a human');
    expect(instructions).toContain('"Move the booking to 9"');
    expect(instructions).toContain('es-ES');
  });

  it('has no memory, history, apps or any tool but hanging up', async () => {
    const env = phoneEnvironment(ROW as never);
    expect(await env.loadHistory('user-1', 'c')).toEqual([]);
    const hangUp = vi.fn();
    const turn = await env.buildTurn({
      linkedAgent: { name: 'Pepe' } as never,
      oxyUser: null,
      language: 'es-ES',
      hangUp,
    } as never);
    expect(Object.keys(turn.tools)).toEqual(['calls']);
    await turn.tools.calls!.execute!({ action: 'hangup' }, { toolCallId: 't', messages: [] });
    expect(hangUp).toHaveBeenCalledOnce();
  });
});
