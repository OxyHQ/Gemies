import type { ClarityClient } from '@clarity.surf/sdk';
import { clarityForOxyService } from '@clarity.surf/sdk/server';

import { oxy } from './oxy.js';

let client: ClarityClient | undefined;

/** Clarity's endpoint. A test points the first call elsewhere through `options.baseUrl`. */
const CLARITY_API_URL = 'https://api.clarity.surf';

export function clarityClient(options: { baseUrl?: string } = {}): ClarityClient {
  if (client) return client;
  client = clarityForOxyService(oxy, { baseUrl: options.baseUrl ?? CLARITY_API_URL });
  return client;
}

export function disposeClarityClient(): void {
  client?.dispose();
  client = undefined;
}
