import { describe, expect, it } from 'vitest';
import { hasNewCanvas, isRedundantContribution } from '../contribution.js';

describe('room contribution backstop', () => {
  it.each([
    'The venue shuts at six.',
    'At 6 p.m. the venue shuts.',
    'El recinto cierra a las seis de la tarde.',
    'The venue is closing at 18:00. Thanks!',
  ])('recognizes %j as the same closing time', (text) => {
    expect(isRedundantContribution(text, ['The venue closes at 18:00.'])).toBe(true);
  });

  it.each([
    'The venue closes at 6 a.m.',
    'The venue opens at six.',
    'The pool closes at six.',
    'The venue does not close at six.',
    'The venue closes at six. The gate locks at 18:15.',
  ])('preserves new information in %j', (text) => {
    expect(isRedundantContribution(text, ['The venue closes at 18:00.'])).toBe(false);
  });

  it('distinguishes quantities, currencies and roles', () => {
    expect(isRedundantContribution('Change: +5%', ['Change: -5%'])).toBe(false);
    expect(isRedundantContribution('Total: €200', ['Total: $200'])).toBe(false);
    expect(isRedundantContribution('Alice pays Bob.', ['Bob pays Alice.'])).toBe(false);
  });

  it('compares proposed answers with facts in the triggering message too', () => {
    expect(
      isRedundantContribution('The venue shuts at six.', [
        'The venue closes at 18:00. When does the last shuttle depart?',
      ]),
    ).toBe(true);
  });

  it('distinguishes an actual new canvas from a new ID on the same canvas', () => {
    const canvas = (id: string, value: string) => ({
      toolCallId: id,
      toolName: 'canvas',
      state: 'result',
      result: { id, type: 'table', title: 'Shuttles', data: { rows: [[value]] } },
    });
    const previous = [
      {
        id: 'm1',
        clientMessageId: 'message',
        role: 'assistant',
        content: 'Here is the table.',
        agentName: 'Bruno',
        toolInvocations: [canvas('first', '17:55')],
      },
    ];
    expect(hasNewCanvas([canvas('other', '17:55')], previous)).toBe(false);
    expect(hasNewCanvas([canvas('other', '18:15')], previous)).toBe(true);
  });
});
