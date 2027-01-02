/**
 * Where the unauthenticated lane of customer support ends (ADR 0004, #139 ws15).
 *
 * `/support/chat` is the one route a visitor with no account may reach inference through. What
 * keeps that from widening is not this file's opinion but a census, so it is read off the source:
 * nothing but the two chat mounts imports the generic handler, the generic mounts stay
 * authenticated, and the support router goes through a loop of its own with the tenant's bounds.
 * `inference-boundary.test.ts` holds the other half (it fails if a third mount of the handler
 * appears), and is untouched.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { codeOfFile, snippet } from '../../__tests__/support/source-code.js';

const src = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const code = (relative: string) => codeOfFile(src(relative));

describe('customer support stays off the generic inference surface', () => {
  it('never reaches the shared chat handler, and reads nothing through a lenient auth', () => {
    for (const file of [
      'routes/support.ts',
      'routes/support-staff.ts',
      'routes/support-tickets.ts',
      'routes/support-inbound-email.ts',
      'lib/support/http.ts',
      'lib/support/runtime.ts',
      'lib/support/tools.ts',
    ]) {
      const source = code(file);
      expect(source, file).not.toContain('handleChatCompletions');
      expect(source, file).not.toContain('optionalAuth');
      expect(source, file).not.toContain('apiKeyRateLimit');
    }
  });

  it('leaves `/alia/chat` and `/v1` as authenticated as they were', () => {
    expect(code('routes/chat.ts')).toContain('authenticateTokenOrApiKey');
    expect(code('routes/v1.ts')).toContain('router.use(authenticateTokenOrApiKey)');
    // And neither names the support tenant or lane.
    expect(code('routes/chat.ts')).not.toContain('support');
    expect(code('routes/v1/chat-completions.ts')).not.toContain('support_');
  });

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

  it('ships the widget script in the image that serves it', () => {
    const dockerfile = readFileSync(src('../Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/AS support-embed/);
    expect(dockerfile).toContain('bun run build:embed');
    expect(dockerfile).toMatch(
      /COPY --from=support-embed --chown=bun:bun \/build\/packages\/support\/dist\/embed\.global\.js \.\/packages\/support\/dist\/embed\.global\.js/,
    );
  });
});
