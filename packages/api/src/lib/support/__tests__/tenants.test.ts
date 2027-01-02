import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findSupportTenant,
  isKnownSupportOrigin,
  OXANA_GEMIE_ID,
  SUPPORT_GEMIE_NAME,
  tenantAllowsOrigin,
} from '../tenants.js';

afterEach(() => vi.unstubAllEnvs());

describe('the tenant registry', () => {
  it('starts with oxy, with its knowledge feed, email, gemie and bounds in code', () => {
    const oxy = findSupportTenant('oxy');
    expect(oxy).toMatchObject({
      id: 'oxy',
      knowledgeApiUrl: 'https://website-api.oxy.so/api/support/knowledge',
      supportEmail: 'support@oxy.so',
      accountTools: false,
      gemie: { agentId: OXANA_GEMIE_ID },
      // Public, and the same key oxy.so renders the challenge with: changing one means changing both.
      turnstileSiteKey: '0x4AAAAAAHNoXLBk8FAdaJQz',
    });
    expect(SUPPORT_GEMIE_NAME).toBe('Oxana');
    expect(oxy?.allowedOrigins).toEqual([
      'https://oxy.so',
      'https://www.oxy.so',
      'https://mention.org',
      'https://gemies.ai',
    ]);
    expect(oxy?.anonymous.maxOutputTokens).toBeLessThan(oxy?.signedIn.maxOutputTokens ?? 0);
    // Every audience runs on the cheapest level, and a visitor is bounded tighter than a person.
    expect([oxy?.anonymous.powerLevel, oxy?.signedIn.powerLevel]).toEqual(['instant', 'instant']);
    expect(oxy?.anonymous.perDay).toBeLessThan(oxy?.signedIn.perDay ?? 0);
    expect(oxy?.anonymous.maxTurns).toBeLessThan(oxy?.signedIn.maxTurns ?? 0);
    // A model id is never configuration here: Kaana resolves the level.
    expect(JSON.stringify(oxy)).not.toMatch(/\w+\/\w+-\d/);
  });

  it('knows no other tenant, and no non-string', () => {
    expect(findSupportTenant('other')).toBeNull();
    expect(findSupportTenant(undefined)).toBeNull();
    expect(findSupportTenant({ id: 'oxy' })).toBeNull();
  });

  it('admits localhost outside production and never in it', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(isKnownSupportOrigin('http://localhost:4317')).toBe(true);
    expect(isKnownSupportOrigin('https://localhost')).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(isKnownSupportOrigin('http://localhost:4317')).toBe(false);
    expect(isKnownSupportOrigin('https://oxy.so')).toBe(true);
    const oxy = findSupportTenant('oxy');
    expect(oxy && tenantAllowsOrigin(oxy, 'https://evil.oxy.so.example')).toBe(false);
  });
});
