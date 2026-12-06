import { describe, expect, it } from 'vitest';
import worker from '../index.js';
import { legalRedirect } from '../index.js';
import { assets } from './assets';

describe('legalRedirect helper', () => {
  it('returns a 301 for /terms (GET)', () => {
    const res = legalRedirect('https://gemies.ai/terms', 'GET');
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://oxy.so/transparency/legal/terms/');
  });

  it('returns a 301 for /terms/ (GET)', () => {
    const res = legalRedirect('https://gemies.ai/terms/', 'GET');
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://oxy.so/transparency/legal/terms/');
  });

  it('returns a 301 for /privacy (GET)', () => {
    const res = legalRedirect('https://gemies.ai/privacy', 'GET');
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://oxy.so/transparency/legal/privacy/');
  });

  it('returns a 301 for /privacy/ (GET)', () => {
    const res = legalRedirect('https://gemies.ai/privacy/', 'GET');
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://oxy.so/transparency/legal/privacy/');
  });

  it('redirects /terms/ via HEAD too', () => {
    const res = legalRedirect('https://gemies.ai/terms/', 'HEAD');
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://oxy.so/transparency/legal/terms/');
  });

  it('returns null for an unrelated path', () => {
    expect(legalRedirect('https://gemies.ai/@pepe', 'GET')).toBeNull();
    expect(legalRedirect('https://gemies.ai/', 'GET')).toBeNull();
  });

  it('returns null for non-GET / non-HEAD methods', () => {
    expect(legalRedirect('https://gemies.ai/terms', 'POST')).toBeNull();
    expect(legalRedirect('https://gemies.ai/terms', 'PUT')).toBeNull();
    expect(legalRedirect('https://gemies.ai/privacy', 'DELETE')).toBeNull();
  });
});

describe('the worker honors legal redirects', () => {
  it('301 GET /terms', async () => {
    const res = await worker.fetch(new Request('https://gemies.ai/terms'), assets());
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://oxy.so/transparency/legal/terms/');
  });

  it('301 GET /privacy', async () => {
    const res = await worker.fetch(new Request('https://gemies.ai/privacy'), assets());
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://oxy.so/transparency/legal/privacy/');
  });

  it('301 GET /terms/', async () => {
    const res = await worker.fetch(new Request('https://gemies.ai/terms/'), assets());
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://oxy.so/transparency/legal/terms/');
  });

  it('301 GET /privacy/', async () => {
    const res = await worker.fetch(new Request('https://gemies.ai/privacy/'), assets());
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://oxy.so/transparency/legal/privacy/');
  });

  it('does NOT redirect POST /terms', async () => {
    const res = await worker.fetch(
      new Request('https://gemies.ai/terms', { method: 'POST' }),
      assets(),
    );
    expect(res.status).toBe(404);
  });
});
