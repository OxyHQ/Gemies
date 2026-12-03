import { assert, describe, expect, it } from 'vitest';
import {
  normalizeChatMedia,
  InvalidChatMedia,
  pollForViewer,
  pollOf,
} from '../../domain/chat-media.js';
import { convertToAISDKMessages } from '../message-converter.js';
import { lastUserText, memberMessages } from '../chat/room/transcript.js';

const contact = { type: 'contact', name: 'Mira', phone: '+34 611111111' };
const location = { type: 'location', latitude: 41.39, longitude: 2.17, title: 'Barcelona' };
const poll = {
  type: 'poll',
  question: 'Which day?',
  options: [
    { id: 'fri', label: 'Friday' },
    { id: 'sat', label: 'Saturday' },
  ],
};
describe('structured chat media', () => {
  it.each([
    { ...contact, phone: undefined },
    { ...contact, email: 'not-an-email' },
    { ...location, latitude: 91 },
    { ...location, longitude: Infinity },
    { ...poll, options: [poll.options[0]] },
    { ...poll, options: [poll.options[0], poll.options[0]] },
    { ...poll, question: ' ' },
  ])('rejects an invalid $type at admission', (bad) => {
    expect(() => normalizeChatMedia([{ role: 'user', content: [bad] }])).toThrow(InvalidChatMedia);
  });
  it('accepts one poll per message and drops server-owned or extra fields from echoed history', () => {
    expect(() => normalizeChatMedia([{ role: 'user', content: [poll, poll] }])).toThrow(
      InvalidChatMedia,
    );
    const echo = [
      {
        role: 'user',
        content: [
          {
            ...poll,
            voters: ['other'],
            options: poll.options.map((o) => ({ ...o, votes: 99, selected: true })),
          },
        ],
      },
    ];
    normalizeChatMedia(echo);
    expect(echo[0].content).toEqual([poll]);
  });
  it('derives the tally by voter and projects only the current viewer’s choice', () => {
    const actual = pollOf([poll]);
    assert(actual);
    expect(pollForViewer(actual, { a: 'fri', b: 'sat', c: 'fri' }, 'b').options).toEqual([
      { id: 'fri', label: 'Friday', votes: 2, selected: false },
      { id: 'sat', label: 'Saturday', votes: 1, selected: true },
    ]);
  });
  it('describes every sendable part in the direct and group model inputs without passing unsupported media types upstream', () => {
    const message = { role: 'user', content: [contact, location, poll] };
    normalizeChatMedia([message]);
    const text = [
      'Mira · +34 611111111',
      'Barcelona · 41.39, 2.17',
      'Which day?\n- Friday\n- Saturday',
    ];
    expect(convertToAISDKMessages([message], new Map())).toEqual([
      { role: 'user', content: text.map((text) => ({ type: 'text', text })) },
    ]);
    expect(lastUserText([message])).toBe(text.join('\n'));
    expect(memberMessages([message])).toEqual([{ role: 'user', content: text.join('\n') }]);
  });
});
