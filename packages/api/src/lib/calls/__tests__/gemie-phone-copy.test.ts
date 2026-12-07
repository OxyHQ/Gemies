import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * How the gemie's phone is spoken of (docs/calls-api.md, "Paying for a gemie's phone"): the user
 * sees "Gemie phone credit", "Gemie phone usage" and "Gemie phone line (monthly)", never "buy a
 * number", "telephony minutes", "calling plan" or "SIM"; and nothing is ever "unlimited" (a fixed
 * allowance is a fixed number of minutes: anything else is misleading advertising).
 */

const root = fileURLToPath(new URL('../../../../../../', import.meta.url));
const tracked = (pathspec: string[]) =>
  execFileSync('git', ['ls-files', '--', ...pathspec], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

/** What carries words a person reads, or that seed what they are charged. */
const COPY_FILES = [
  ...tracked([
    'packages/api/src/lib/calls',
    'packages/api/src/domain/gemie-phone.ts',
    'packages/api/src/domain/phone-billing.ts',
    'packages/api/src/db/calls/phoneWalletRepository.ts',
    'packages/api/src/internal/providers/lib/seed-features.ts',
    'packages/api/drizzle/0205_gemie_phone_billing.sql',
    'packages/sdk/src/calls.ts',
    'docs/calls-api.md',
  ]),
].filter((file) => !file.includes('__tests__/'));

const read = (file: string) => readFileSync(`${root}${file}`, 'utf8');

describe('what the gemie phone is called', () => {
  it('reads the files that matter', () => {
    expect(COPY_FILES).toContain('docs/calls-api.md');
    expect(COPY_FILES).toContain('packages/api/drizzle/0205_gemie_phone_billing.sql');
    expect(COPY_FILES).toContain('packages/api/src/lib/calls/phone-ledger.ts');
  });

  it('never promises anything unlimited', () => {
    const offenders = COPY_FILES.filter((file) =>
      /unlimited|infinite|\bunmetered\b|no limit on (minutes|calls)/i.test(
        // The one sentence that forbids it is the rule's own statement.
        read(file).replace(/never[^\n]*unlimited[^\n]*/gi, ''),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('has no sentinel for “no limit” in the plan allowance', () => {
    const seed = read('packages/api/src/internal/providers/lib/seed-features.ts');
    const block = seed.slice(seed.indexOf("featureId: 'gemie-phone-monthly-minutes'"));
    expect(block).not.toMatch(/limitValue:\s*-1|Infinity|MAX_SAFE_INTEGER/);
  });

  it('names the ledger items as the gemie’s phone, in the words people read', () => {
    const repository = read('packages/api/src/db/calls/phoneWalletRepository.ts');
    expect(repository).toContain("top_up: 'Gemie phone credit'");
    expect(repository).toContain("usage: 'Gemie phone usage'");
    expect(repository).toContain("line_fee: 'Gemie phone line (monthly)'");
  });

  it('does not sell numbers, telephony minutes, calling plans or SIMs in anything a person reads', () => {
    const offenders = COPY_FILES.filter(
      (file) =>
        // The docs and code comments say what is NOT done; user-facing strings are what is held.
        !file.endsWith('.md') &&
        /(['"`])[^'"`\n]*(buy a (phone )?number|buy a line|telephony minutes|calling plan|\bSIM\b)[^'"`\n]*\1/i.test(
          read(file),
        ),
    );
    expect(offenders).toEqual([]);
  });
});
