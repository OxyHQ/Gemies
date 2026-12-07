import { describe, expect, it, vi } from 'vitest';

vi.mock('../../logger.js', () => {
  const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: new Proxy({}, { get: () => quiet }) };
});

const { harness, START, until, pcmBase64 } = await import('./support.js');

/**
 * The gemie's side of ending a call, and a call the gemie placed (docs/calls-api.md): it speaks
 * first, records what is said, says goodbye when the person wraps up and hangs up by itself.
 */

type Harness = ReturnType<typeof harness>;

const LIMITS = { hangupGraceMs: 20, goodbyeWaitMs: 400 };

async function opened(options: Parameters<typeof harness>[0] = {}, callId?: string) {
  const h = harness({ ...options, limits: { ...LIMITS, ...options.limits } });
  await h.call.open({ ...START, ...(callId === undefined ? {} : { callId }) });
  await until('session.ready', () => h.sink.types().includes('session.ready'));
  return h;
}

/** The person says one thing, transcribed. */
function says(h: Harness, itemId: string, transcript: string) {
  const session = h.session();
  session.emit({ type: 'input_audio.speech_started', itemId, audioStartMs: 0 });
  session.emit({ type: 'input_audio.speech_stopped', itemId, audioEndMs: 800 });
  session.emit({ type: 'input_audio.committed', itemId });
  session.emit({
    type: 'transcript.done',
    source: 'input_audio',
    itemId,
    contentIndex: 0,
    transcript,
  });
}

/** The gemie answers, aloud, for `ms` milliseconds. */
function answers(h: Harness, responseId: string, text: string, ms = 40) {
  const session = h.session();
  const itemId = `a-${responseId}`;
  session.emit({ type: 'response.created', responseId });
  session.emit({
    type: 'output_audio.delta',
    itemId,
    responseId,
    contentIndex: 0,
    format: 'pcm16_24khz',
    data: pcmBase64(ms),
  });
  session.emit({
    type: 'transcript.done',
    source: 'output_audio',
    itemId,
    contentIndex: 0,
    responseId,
    transcript: text,
  });
  session.emit({
    type: 'response.done',
    responseId,
    status: 'completed',
    units: [],
    usageSource: 'oxy_measured',
  });
}

const closed = (h: Harness) => h.sink.find('session.closed')[0];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the person wraps up', () => {
  it('lets the goodbye play out, then hangs up on the gemie’s side', async () => {
    const h = await opened();
    const started = Date.now();
    says(h, 'u1', 'Vale, hablamos luego.');
    answers(h, 'r1', '¡Hasta luego!', 300);
    await until('session.closed', () => closed(h) !== undefined);
    // Not before the 300 ms of goodbye it sent could have been heard.
    expect(Date.now() - started).toBeGreaterThanOrEqual(280);
    expect(closed(h)).toMatchObject({ reason: 'hangup', endedBy: 'gemie' });
    expect(h.finishCall).toHaveBeenCalledWith(h.call.callId, 'hangup');
  });

  it('hangs up when the goodbye was already said before their words were transcribed', async () => {
    const h = await opened();
    const session = h.session();
    session.emit({ type: 'input_audio.speech_started', itemId: 'u1', audioStartMs: 0 });
    session.emit({ type: 'input_audio.speech_stopped', itemId: 'u1', audioEndMs: 800 });
    session.emit({ type: 'input_audio.committed', itemId: 'u1' });
    answers(h, 'r1', 'Bye!');
    session.emit({
      type: 'transcript.done',
      source: 'input_audio',
      itemId: 'u1',
      contentIndex: 0,
      transcript: 'Bye',
    });
    await until('session.closed', () => closed(h) !== undefined, 300);
    expect(closed(h)).toMatchObject({ endedBy: 'gemie' });
  });

  it('hangs up even when no goodbye ever comes', async () => {
    const h = await opened();
    says(h, 'u1', 'bye');
    await until('session.closed', () => closed(h) !== undefined);
    expect(closed(h)).toMatchObject({ endedBy: 'gemie' });
  });

  it('stays when they go on talking after the goodbye began', async () => {
    const h = await opened();
    says(h, 'u1', 'ya hablamos');
    says(h, 'u2', 'ah, espera, una cosa más');
    answers(h, 'r1', 'Dime.');
    await pause(LIMITS.goodbyeWaitMs + 100);
    expect(closed(h)).toBeUndefined();
    await h.call.end('hangup');
    // Their own hang-up is theirs.
    expect(closed(h)).not.toHaveProperty('endedBy');
  });

  it('does not hang up over somebody still speaking', async () => {
    const h = await opened();
    says(h, 'u1', 'bye');
    h.session().emit({ type: 'input_audio.speech_started', itemId: 'u2', audioStartMs: 900 });
    await pause(LIMITS.goodbyeWaitMs + 100);
    expect(closed(h)).toBeUndefined();
    await h.call.end('hangup');
  });

  it('keeps going for anything that is not a goodbye', async () => {
    const h = await opened();
    says(h, 'u1', 'de eso ya hablamos');
    answers(h, 'r1', 'Cierto.');
    await pause(100);
    expect(closed(h)).toBeUndefined();
    await h.call.end('hangup');
  });
});

describe('the gemie’s tool hangs up', () => {
  it('after the answer that follows the tool has been said', async () => {
    const h = await opened();
    says(h, 'u1', 'ok you can go now');
    await until('heard', () => h.sink.types().includes('transcript.done'));
    h.turnInputs[0]!.hangUp();
    await pause(100);
    // Nothing said since: it waits for the goodbye.
    expect(closed(h)).toBeUndefined();
    answers(h, 'r2', 'Talk soon.');
    await until('session.closed', () => closed(h) !== undefined, 300);
    expect(closed(h)).toMatchObject({ reason: 'hangup', endedBy: 'gemie' });
  });
});

describe('saying it is an AI, first', () => {
  const OPENING =
    '## Your first words\nSay exactly: "Hello, an AI assistant. This call is transcribed."';

  it('creates a phone call’s first response with the opening in its instructions', async () => {
    const h = await opened(
      { gemieCall: { id: 'call_1', purpose: 'Your flight moved', opening: OPENING } },
      'call_1',
    );
    await until('greeting asked', () => h.commands('response.create').length === 1);
    const [first] = h.commands('response.create');
    expect(first).toMatchObject({
      response: { instructions: expect.stringContaining('This call is transcribed.') },
    });
    // The session's own instructions come first, the opening last: nothing outranks it.
    const { instructions } = (first as { response: { instructions: string } }).response;
    expect(instructions.startsWith('INSTRUCTIONS(')).toBe(true);
    expect(instructions.endsWith(OPENING)).toBe(true);
  });

  it('leaves a call with no opening (an app call) as it was', async () => {
    const h = await opened({}, 'call_1');
    await until('greeting asked', () => h.commands('response.create').length === 1);
    expect(h.commands('response.create')[0]).not.toHaveProperty('response');
  });
});

describe('a call the gemie placed', () => {
  it('claims the ringing call, speaks first, records both sides and ends it', async () => {
    const h = await opened({}, 'call_1');
    expect(h.gemieCalls.answer).toHaveBeenCalledWith({
      id: 'call_1',
      oxyUserId: 'user-1',
      agentId: expect.any(String),
      conversationId: START.conversationId,
      voiceCallId: h.call.callId,
    });
    expect(h.turnInputs[0]!.callPurpose).toBe('Your flight moved');
    await until('greeting asked', () => h.commands('response.create').length === 1);
    answers(h, 'r1', 'Hi! Your flight moved.');
    await until('speaking', () => h.sink.find('assistant.speaking').length === 1);
    expect(h.sink.find('assistant.speaking')).toMatchObject([{ itemId: 'a-r1' }]);
    says(h, 'u1', 'Thanks, bye');
    answers(h, 'r2', 'Bye!');
    await until('session.closed', () => closed(h) !== undefined);
    expect(h.gemieCalls.record.mock.calls.flatMap(([, entries]) => entries)).toMatchObject([
      { speaker: 'gemie', text: 'Hi! Your flight moved.' },
      { speaker: 'user', text: 'Thanks, bye' },
      { speaker: 'gemie', text: 'Bye!' },
    ]);
    expect(h.gemieCalls.finish).toHaveBeenCalledWith('call_1', 'ended', 'conversation_ended');
  });

  it('records the person’s own hang-up as theirs', async () => {
    const h = await opened({}, 'call_1');
    await h.call.end('hangup');
    expect(h.gemieCalls.finish).toHaveBeenCalledWith('call_1', 'ended', 'user_hangup');
  });

  it('says who hung up when it was asked from outside the session', async () => {
    const h = await opened({}, 'call_1');
    await h.held()!.hangUp('gemie');
    expect(closed(h)).toMatchObject({ reason: 'hangup', endedBy: 'gemie' });
    expect(h.gemieCalls.finish).toHaveBeenCalledWith('call_1', 'ended', 'gemie_hangup');
  });

  it('is call-unavailable when it is not ringing any more, before anything is dialled', async () => {
    const h = harness({ gemieCall: null });
    await h.call.open({ ...START, callId: 'call_gone' });
    await until('session.closed', () => closed(h) !== undefined);
    expect(h.sink.find('error')[0]).toMatchObject({ code: 'call-unavailable' });
    expect(h.startCall).not.toHaveBeenCalled();
    expect(h.reserve).not.toHaveBeenCalled();
    expect(h.server.sessions).toHaveLength(0);
    expect(h.gemieCalls.finish).not.toHaveBeenCalled();
  });

  it('fails the claimed call when the session cannot open', async () => {
    const h = harness({ noKaana: true });
    await h.call.open({ ...START, callId: 'call_1' });
    await until('session.closed', () => closed(h) !== undefined);
    expect(h.gemieCalls.finish).toHaveBeenCalledWith('call_1', 'failed', 'error');
  });

  it('is never claimed by a person without voice calls on their plan', async () => {
    const h = harness({ voiceMode: false });
    await h.call.open({ ...START, callId: 'call_1' });
    await until('session.closed', () => closed(h) !== undefined);
    expect(h.gemieCalls.answer).not.toHaveBeenCalled();
  });

  it('is not claimed by an ordinary call, which records no call transcript', async () => {
    const h = await opened();
    says(h, 'u1', 'hello');
    answers(h, 'r1', 'Hi.');
    await until('persisted', () => h.persisted.flat().length === 2);
    await h.call.end('hangup');
    expect(h.gemieCalls.answer).not.toHaveBeenCalled();
    expect(h.gemieCalls.record).not.toHaveBeenCalled();
    expect(h.gemieCalls.finish).not.toHaveBeenCalled();
    expect(h.commands('response.create')).toHaveLength(0);
  });
});
