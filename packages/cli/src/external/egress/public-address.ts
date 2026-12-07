/**
 * This computer's public addresses, as Gemies' own edge sees them (Cloudflare's `/cdn-cgi/trace` on
 * the API host): one request over IPv4 and one over IPv6. They are never dialled for a routed
 * browser (`filter.ts`). A family that does not answer is left out.
 */
import { request } from 'node:https';
import { isIP } from 'node:net';

const TIMEOUT_MS = 5000;

export function parseTraceAddress(body: string): string | null {
  const address = /^ip=(.+)$/m.exec(body)?.[1]?.trim() ?? '';
  return isIP(address) ? address : null;
}

function traceOver(url: URL, family: 4 | 6): Promise<string | null> {
  return new Promise((resolve) => {
    const outgoing = request(url, { family, timeout: TIMEOUT_MS }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        if (body.length < 4096) body += chunk;
      });
      response.on('end', () => resolve(parseTraceAddress(body)));
      response.on('error', () => resolve(null));
    });
    outgoing.on('timeout', () => outgoing.destroy());
    outgoing.on('error', () => resolve(null));
    outgoing.on('close', () => resolve(null));
    outgoing.end();
  });
}

export async function publicAddresses(apiBaseUrl: string): Promise<string[]> {
  const url = new URL('/cdn-cgi/trace', apiBaseUrl);
  if (url.protocol !== 'https:') return [];
  const found = await Promise.all([traceOver(url, 4), traceOver(url, 6)]);
  return found.filter((address): address is string => address !== null);
}
