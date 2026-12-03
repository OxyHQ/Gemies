import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChatMessageMedia } from '../../../sdk/src/runtime/message-media';
import { DemoPlayback } from '../demo-playback';

vi.mock('../demo-link-preview', () => ({
  GEMIES_HOME: 'https://gemies.ai',
  demoLinkPreview: (url: string) => ({ url, siteName: 'gemies.ai', title: 'Gemies' }),
}));

const pepe = { id: 'fixture-0', name: 'Pepe' };
const mira = { id: 'fixture-1', name: 'Mira' };
const luna = { id: 'fixture-2', name: 'Luna' };
const roster = [pepe, mira, luna];
const cards = ['meetup-poll', 'meetup-location', 'meetup-contact'];

describe('automatic demo stream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets three group members send their own cards in separate turns, then closes the story', () => {
    const chat = new DemoPlayback([], pepe, true, roster);
    const messages = () => chat.getSnapshot().messages;
    const delivered = () => messages().filter((m) => cards.includes(m.id));
    const leave = chat.activate();
    expect(messages().map((m) => m.content)).toEqual(['¿Qué queda por comprobar en la demo?', '']);
    vi.advanceTimersByTime(5280);
    expect(messages()[1]?.content).toContain('comprobaciones.\u2029Después');
    expect(chat.getSnapshot().busy).toBe(false);
    vi.advanceTimersByTime(4549);
    expect(delivered()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(delivered().map((m) => m.id)).toEqual(['meetup-poll']);
    vi.advanceTimersByTime(5650);
    expect(delivered().map((m) => m.id)).toEqual(['meetup-poll', 'meetup-location']);
    vi.advanceTimersByTime(5550);
    expect(delivered().map((m) => [m.id, m.role, m.agentInfo])).toEqual([
      ['meetup-poll', 'assistant', mira],
      ['meetup-location', 'assistant', luna],
      ['meetup-contact', 'assistant', pepe],
    ]);
    expect(
      delivered().every((m) => Array.isArray(m.content) && isChatMessageMedia(m.content[0])),
    ).toBe(true);
    vi.advanceTimersByTime(8550);
    const last = messages().at(-1);
    expect(last).toMatchObject({
      id: 'meetup-wrap',
      isStreaming: false,
      linkPreview: { url: 'https://gemies.ai' },
    });
    expect(last?.content).toContain('https://gemies.ai');
    expect(vi.getTimerCount()).toBe(0);
    expect(
      new Set(messages().flatMap((m) => (m.createdAt ? [m.createdAt] : []))).size,
    ).toBeGreaterThan(6);
    const final = chat.getSnapshot();
    leave();
    chat.activate();
    vi.runAllTimers();
    expect(chat.getSnapshot()).toBe(final);
  });

  it('freezes fractional typing time and reading pauses, keeps votes and never repeats a scene', () => {
    const chat = new DemoPlayback([], mira, true);
    const message = (id: string) => chat.getSnapshot().messages.find((m) => m.id === id);
    let leave = chat.activate();
    vi.advanceTimersByTime(230);
    leave();
    const saved = chat.getSnapshot();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(chat.getSnapshot()).toBe(saved);
    leave = chat.activate();
    vi.advanceTimersByTime(199);
    expect(message('demo-gemie-1')?.content).toBe('');
    vi.advanceTimersByTime(1);
    expect(message('demo-gemie-1')?.content).toBe('Lo he añadido ');
    vi.advanceTimersByTime(9400);
    expect(message('meetup-poll')).toBeDefined();
    chat.voteOnPoll('meetup-poll', 'morning');
    chat.voteOnPoll('meetup-poll', 'morning');
    expect(message('meetup-poll')?.content).toMatchObject([
      {
        options: [
          { votes: 3, selected: true },
          { votes: 1, selected: false },
        ],
      },
    ]);
    vi.advanceTimersByTime(1490);
    leave();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    chat.activate();
    vi.advanceTimersByTime(9);
    expect(message('meetup-directions')).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(message('meetup-directions')).toMatchObject({ isStreaming: true });
    vi.runAllTimers();
    const all = chat.getSnapshot().messages;
    expect(all.filter((m) => m.id === 'meetup-poll')).toHaveLength(1);
    expect(all.filter((m) => m.role === 'assistant').every((m) => m.agentInfo === mira)).toBe(true);
    expect(message('meetup-poll')?.content).toMatchObject([
      { options: [{ votes: 3, selected: true }, { votes: 1 }] },
    ]);
    chat.voteOnPoll('meetup-poll', 'afternoon');
    expect(message('meetup-poll')?.content).toMatchObject([
      { options: [{ votes: 2 }, { votes: 2, selected: true }] },
    ]);
    chat.voteOnPoll('meetup-poll', null);
    expect(message('meetup-poll')?.content).toMatchObject([
      { options: [{ votes: 2 }, { votes: 1, selected: false }] },
    ]);
  });

  it('answers real sends in order before the next scene and interrupts a reading pause for a new send', () => {
    const chat = new DemoPlayback([], pepe, true, roster);
    chat.activate();
    vi.advanceTimersByTime(400);
    expect(chat.send({ content: 'Otra consulta' })).toBe(true);
    const contact = { type: 'contact', name: 'Alicia', phone: '+34 555 010 101' };
    expect(chat.send({ content: [contact] })).toBe(true);
    vi.advanceTimersByTime(4880);
    const ids = () => chat.getSnapshot().messages.map((m) => m.id);
    expect(ids()).toEqual([
      'demo-user-1',
      'demo-gemie-1',
      'demo-user-2',
      'demo-user-3',
      'demo-gemie-2',
    ]);
    vi.advanceTimersByTime(6600);
    const contactAnswer = chat.getSnapshot().messages.at(-1);
    expect(contactAnswer).toMatchObject({
      id: 'demo-gemie-3',
      content: expect.stringContaining('Gracias por el contacto'),
      isStreaming: false,
    });
    expect(ids()).not.toContain('meetup-plan');
    vi.advanceTimersByTime(500);
    expect(chat.send({ content: 'Recibido' })).toBe(true);
    expect(chat.getSnapshot().messages.at(-1)).toMatchObject({
      id: 'demo-gemie-4',
      isStreaming: true,
    });
    vi.runAllTimers();
    expect(ids().indexOf('meetup-plan')).toBeGreaterThan(ids().indexOf('demo-gemie-4'));
    expect(ids().filter((id) => cards.includes(id))).toEqual(cards);
    expect(new Set(ids()).size).toEqual(ids().length);
  });

  it('keeps Alia on the short example with stop and independent sessions', () => {
    const alia = new DemoPlayback([], { id: 'alia', name: 'Alia' }, false);
    alia.activate();
    vi.advanceTimersByTime(430);
    expect(alia.send({ content: 'Otra pregunta' })).toBe(false);
    alia.stop();
    expect(alia.getSnapshot()).toMatchObject({
      busy: false,
      messages: [{ role: 'user' }, { turnOutcome: 'cancelled' }],
    });
    expect(alia.send({ content: 'Un turno más' })).toBe(true);
    vi.runAllTimers();
    expect(alia.getSnapshot().messages.map((m) => m.id)).toEqual([
      'demo-user-1',
      'demo-gemie-1',
      'demo-user-2',
      'demo-gemie-2',
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
