import { afterEach, describe, expect, it, vi } from 'vitest';
import { findSupportTenant, isKnownSupportOrigin, tenantAllowsOrigin } from '../tenants.js';

afterEach(() => vi.unstubAllEnvs());

describe('the tenant registry', () => {
  it('starts with oxy, with its help centre, status, email and bounds in code', () => {
    const oxy = findSupportTenant('oxy');
    expect(oxy).toMatchObject({
      id: 'oxy',
      helpCentreApiUrl: 'https://website-api.oxy.so/api/help',
      statusApiUrl: 'https://website-api.oxy.so/api/status',
      supportEmail: 'support@oxy.so',
    });
    expect(oxy?.allowedOrigins).toEqual([
      'https://oxy.so',
      'https://www.oxy.so',
      'https://mention.org',
      'https://gemies.ai',
    ]);
    expect(oxy?.anonymous.maxOutputTokens).toBeLessThan(oxy?.signedIn.maxOutputTokens ?? 0);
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
