import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CALL_CHANNELS,
  CALL_DIRECTIONS,
  CALL_END_REASONS,
  CALL_ERROR_CODES,
  CALL_EVENTS,
  CALL_PROVIDERS,
  CALL_SPEAKERS,
  CALL_STATUSES,
  CALL_TRANSITIONS,
  canTransitionCall,
  statusesLeadingTo,
} from '../domain/call.js';
import { VOICE_ERROR_TEXT } from '../lib/voice/errors.js';
import { parseVoiceClientEvent } from '../lib/voice/protocol.js';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

/** The SDK restates the contract: the API does not compile it, so it is read off disk. */
const sdkCalls = read('../../../sdk/src/calls.ts');
const sdkVoice = read('../../../sdk/src/lib/voice-protocol.ts');

const quoted = (source: string) => [...source.matchAll(/'([a-z][\w.-]*)'/g)].map((m) => m[1]!);

const sdkTuple = (name: string): string[] =>
  quoted(new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const`).exec(sdkCalls)?.[1] ?? '');

describe('calls, in the API and the SDK', () => {
  it.each([
    ['CALL_CHANNELS', CALL_CHANNELS],
    ['CALL_DIRECTIONS', CALL_DIRECTIONS],
    ['CALL_STATUSES', CALL_STATUSES],
    ['CALL_END_REASONS', CALL_END_REASONS],
    ['CALL_SPEAKERS', CALL_SPEAKERS],
    ['CALL_ERROR_CODES', CALL_ERROR_CODES],
    ['CALL_EVENTS', CALL_EVENTS],
    ['CALL_PROVIDERS', CALL_PROVIDERS],
  ])('names the same %s', (name, values) => {
    expect(sdkTuple(name)).toEqual([...values]);
  });

  it('names the same voice errors', () => {
    const block = sdkVoice.slice(sdkVoice.indexOf('const SERVER_ERROR_CODES'));
    expect(quoted(block.slice(0, block.indexOf(']);'))).sort()).toEqual(
      Object.keys(VOICE_ERROR_TEXT).sort(),
    );
  });

  it('reads the callId a client answers with, and refuses a malformed one', () => {
    const start = {
      type: 'session.start',
      protocol: 2,
      conversationId: 'c',
      voice: 'female',
      locale: 'es-ES',
      callId: 'call_1',
    };
    expect(parseVoiceClientEvent(JSON.stringify(start))).toEqual(start);
    expect(parseVoiceClientEvent(JSON.stringify({ ...start, callId: 'a b' }))).toBeNull();
  });
});

describe('the states of a call', () => {
  it('only an approval starts a proposal ringing, and nothing returns to an earlier state', () => {
    expect(statusesLeadingTo('proposed')).toEqual([]);
    expect(statusesLeadingTo('ringing')).toEqual(['proposed']);
    expect(statusesLeadingTo('active')).toEqual(['ringing']);
    expect(statusesLeadingTo('expired')).toEqual(['proposed']);
    expect(statusesLeadingTo('declined')).toEqual(['proposed', 'ringing']);
    expect(statusesLeadingTo('missed')).toEqual(['ringing']);
    expect(statusesLeadingTo('ended')).toEqual(['proposed', 'ringing', 'active']);
    expect(statusesLeadingTo('failed')).toEqual(['proposed', 'ringing', 'active']);
    // A proposal is never answered without being approved first.
    expect(canTransitionCall('proposed', 'active')).toBe(false);
    for (const final of ['ended', 'failed', 'declined', 'missed', 'expired'] as const) {
      expect(CALL_TRANSITIONS[final]).toEqual([]);
      expect(canTransitionCall(final, 'active')).toBe(false);
    }
  });
});
