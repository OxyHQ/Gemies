import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { phoneCallTwiml } from '../twilio/twiml.js';

/**
 * The product rule behind a gemie's telephone number (docs/calls-api.md, "What a gemie's line never
 * does"): the AI is always the one speaking. A person never talks THROUGH the number to somebody
 * else, nothing bridges, conferences or transfers a call to a human, and nothing forwards a call
 * or a text to a person's own phone. A number is never ported or handed over.
 *
 * Source censuses, like `own-number.test.ts` does for buying: they read every tracked source file,
 * so a new file cannot slip past one by being new.
 */

const source = fileURLToPath(new URL('../../../', import.meta.url));
const files = execFileSync('git', ['ls-files', '--', '.'], { cwd: source, encoding: 'utf8' })
  .split('\n')
  .filter(
    (file) => file.endsWith('.ts') && !file.includes('__tests__/') && !/\.test\.ts$/.test(file),
  );

function offenders(pattern: RegExp): string[] {
  return files.filter((file) => pattern.test(readFileSync(`${source}${file}`, 'utf8')));
}

describe('nothing connects a person into a phone call', () => {
  it('reads the whole API', () => {
    expect(files.length).toBeGreaterThan(400);
    expect(files).toContain('lib/calls/twilio/twiml.ts');
  });

  it('has no Twilio verb or resource that bridges, conferences, transfers or forwards', () => {
    expect(
      offenders(
        /<Dial\b|<Conference\b|<Refer\b|<Sms\b|<Message\b|<Enqueue\b|<Queue\b|\/Conferences\b|\/Participants\b|\/Messages(\.json)?\b|Dial\(|conferences\.|participants\./,
      ),
    ).toEqual([]);
  });

  it('has no LiveKit way to move a call to somebody, or to add anybody to its room', () => {
    expect(
      offenders(
        /transferSipParticipant|TransferSIPParticipant|SipTransfer|referTo|sip:[^'"]*;transfer|updateParticipant\(|mutePublishedTrack|canPublish:\s*true[^}]*roomAdmin/,
      ),
    ).toEqual([]);
  });

  it('has no call forwarding, SMS relay, bridge or warm transfer', () => {
    expect(
      offenders(
        /forwardTo\b|forwardingNumber|callForward|call_forward|smsRelay|relaySms|warmTransfer|transferToHuman|transferToOwner|handoffToHuman|bridgeCall|bridgeTo\b|patchThrough/i,
      ),
    ).toEqual([]);
  });

  it('has no way to port a number out or to give it to a person', () => {
    expect(
      offenders(
        /\bport_out\b|PortOutRequest|portingOrder|PortingOrder|assignNumberToUser|transferNumber|exportNumber|giveNumber|phoneNumberPortOut|portPhoneNumber/,
      ),
    ).toEqual([]);
  });

  it('answers a phone call with a media stream to the gemie and a hang-up, and nothing else', () => {
    const twiml = phoneCallTwiml({
      streamUrl: 'wss://api.gemies.ai/webhooks/twilio/media',
      callId: 'call_1',
      token: 't',
    });
    const verbs = [...twiml.matchAll(/<([A-Z][A-Za-z]*)/g)].map((match) => match[1]);
    expect(new Set(verbs)).toEqual(
      new Set(['Response', 'Connect', 'Stream', 'Parameter', 'Hangup']),
    );
  });
});
