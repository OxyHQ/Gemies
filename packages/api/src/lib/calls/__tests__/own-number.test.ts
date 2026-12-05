import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * A gemie's own number (docs/calls-api.md, "A gemie's own number"): a number is only ever bought
 * by hand, by somebody allowed to spend. Nothing in this API searches for, buys or releases one.
 * (The calling itself is `inbound.pgdb.test.ts` and `livekit.test.ts`.)
 */

describe('no code path buys a number', () => {
  it('names neither of Twilio’s number search or purchase resources anywhere in the API', () => {
    const source = fileURLToPath(new URL('../../../', import.meta.url));
    const self = 'own-number.test.ts';
    const files = execFileSync('git', ['ls-files', '--', '.'], { cwd: source, encoding: 'utf8' })
      .split('\n')
      .filter((file) => file.endsWith('.ts') && !file.endsWith(self));
    expect(files.length).toBeGreaterThan(400);
    expect(files).toContain('lib/calls/twilio/provider.ts');
    const offenders = files.filter((file) =>
      /AvailablePhoneNumbers|IncomingPhoneNumbers|availablePhoneNumbers|incomingPhoneNumbers/.test(
        readFileSync(`${source}${file}`, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
