import { describe, expect, it } from 'vitest';
import worker from '../index.js';
import { assets } from './assets';

describe('the app has one origin', () => {
  it('sends www.gemies.ai to the apex, keeping the path and query', async () => {
    const response = await worker.fetch(
      new Request('https://www.gemies.ai/@pepe?thread=1'),
      assets(),
    );
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://gemies.ai/@pepe?thread=1');
  });

  it('serves the apex itself', async () => {
    const response = await worker.fetch(new Request('https://gemies.ai/'), assets());
    expect(response.status).toBe(200);
  });
});
