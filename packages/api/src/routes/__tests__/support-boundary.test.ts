/**
 * Where the unauthenticated lane of customer support ends (ADR 0054, which amends ADR 0004).
 *
 * A visitor with no account reaches inference through the ordinary chat handler, as a support
 * principal, and only to talk to a support gemie. What keeps that from widening is not this file's
 * opinion but a census read off the source: one module mints the principal, a counted few ask for it,
 * and the generic mounts stay as authenticated as they were. `support-principal.test.ts` walks every
 * route; `inference-boundary.test.ts` fails if a third mount of the handler appears.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { codeOfFile, snippet } from '../../__tests__/support/source-code.js';

const src = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const code = (relative: string) => codeOfFile(src(relative));

/** Everything that knows a visitor exists. A new entry is somebody deciding that it should. */
const READERS = [
  'index.ts',
  'lib/chat/turn-control.ts',
  'lib/chat/turn-owner.ts',
  'lib/chat/turn-replay/resume.ts',
  'lib/support/guarded-entry.ts',
  'middleware/auth.ts',
  'middleware/support-principal.ts',
  'routes/conversations.ts',
  'routes/v1/agents.ts',
];

/** Every production source whose code (not its comments) says `text`. */
const sourcesSaying = (text: string): string[] =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts'], {
    cwd: src('.'),
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => file !== '' && !file.includes('__tests__'))
    .filter((file) => code(file).includes(snippet(text)))
    .sort();

describe('customer support has no conversation engine of its own', () => {
  it('runs no model loop and mounts no chat', () => {
    for (const file of [
      'routes/support.ts',
      'routes/support-staff.ts',
      'routes/support-tickets.ts',
      'routes/support-inbound-email.ts',
      'lib/support/http.ts',
      'lib/support/tools.ts',
      'lib/support/guarded-entry.ts',
    ]) {
      const source = code(file);
      expect(source, file).not.toContain('streamText');
      expect(source, file).not.toContain('handleChatCompletions');
      expect(source, file).not.toContain('optionalAuth');
    }
    // The one model request the served code makes itself is the scope check. `scripts/support-eval.ts` is
    // a one-shot that is never mounted or served: it runs her pipeline by hand, so a deployed answer can be
    // read without a visitor's Turnstile token.
    const support = sourcesSaying('generateText(').filter((file) => file.includes('support'));
    expect(support.filter((file) => !file.startsWith('scripts/'))).toEqual([
      'lib/support/topic-guard.ts',
    ]);
    expect(support.filter((file) => file.startsWith('scripts/'))).toEqual([
      'scripts/support-eval.ts',
    ]);
  });
});

describe('the anonymous principal', () => {
  it('is put on a request by the gate alone', () => {
    expect(sourcesSaying('req.supportPrincipal = ')).toEqual(['middleware/support-principal.ts']);
    expect(sourcesSaying('readSupportSession(')).toEqual([
      'lib/support/session.ts',
      'middleware/support-principal.ts',
    ]);
  });

  it('is read only where a visitor’s routes are served', () => {
    expect(sourcesSaying('supportPrincipal')).toEqual(READERS);
  });

  it('is never made into a user', () => {
    for (const file of READERS) {
      expect(code(file), file).not.toMatch(/req\.user\s*=[^=]*[sS]upportPrincipal/);
    }
    expect(code('middleware/support-principal.ts')).not.toContain('req.user');
  });

  it('leaves `/alia/chat` and the rest of `/v1` as authenticated as they were', () => {
    expect(code('routes/chat.ts')).toContain('authenticateTokenOrApiKey');
    expect(code('routes/chat.ts')).not.toContain('support');
    expect(code('routes/v1.ts')).toContain('authenticateTokenOrApiKey');
  });
});

describe('customer support beside the chat', () => {
  it('is mounted in index.ts at /support, beside the limits every route gets', () => {
    const index = code('index.ts');
    const mount = index.indexOf(snippet("app.use('/support', supportRouter);"));
    expect(mount).toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(index.indexOf(snippet('app.use(noStoreByDefault)')));
    expect(mount).toBeGreaterThan(index.indexOf(snippet('createOxyRateLimit(oxy')));
  });

  it('checks a credential that is presented and asks for none otherwise', () => {
    const route = code('routes/support.ts');
    const http = code('lib/support/http.ts');
    expect(http).toContain(snippet('authenticateToken(req, res'));
    expect(http).toContain('oxy_sk_');
    // A visitor's identity is the verified account, never a body field.
    expect(route).not.toMatch(/body\.(?:userId|user_id|accountId|actor)/);
    expect(code('lib/support/tools.ts')).not.toMatch(/userId:\s*z\./);
  });

  it('puts every staff route behind the operator key, and never behind a lenient auth', () => {
    const staff = code('routes/support-staff.ts');
    // Every route but `/me` is declared through `guarded`, which is `identify` + `requireStaff`.
    expect(staff).toContain('[identify,requireStaff,');
    expect(staff).toContain('SUPPORT_STAFF_PERMISSION');
    expect(staff).not.toContain('optionalAuth');
    // Staff authority is never a body or query field.
    expect(staff).not.toMatch(/(?:body|query)\.(?:userId|isStaff|staff)/);
    const routes = staff.match(/router\.(?:get|post)\(/g) ?? [];
    const guardedRoutes = staff.match(/\.\.\.guarded\(/g) ?? [];
    // `/me` is the only route declared outside `guarded`.
    expect(routes.length - guardedRoutes.length).toBe(1);
  });

  it('never selects an internal note for a customer', () => {
    const repository = code('db/support/supportRepository.ts');
    const list = repository.slice(repository.indexOf('function listCustomerMessages') - 20);
    expect(list.slice(0, list.indexOf('orderBy'))).toContain('isInternalNote');
    expect(code('routes/support-tickets.ts')).not.toContain('listSupportMessages');
  });
});
