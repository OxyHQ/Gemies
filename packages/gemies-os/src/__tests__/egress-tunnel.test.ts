/**
 * The routed listener (ADR 0053): it serves one session's credentials through its tunnel and has no
 * way out of its own, so with no tunnel it reaches nothing.
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  decodeEgressDestination,
  decodeEgressFrame,
  EGRESS_FRAME,
  encodeEgressFrame,
} from '@gemies/os-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type EgressTunnelServer, startEgressTunnel } from '../browser/egress-tunnel.js';

const TOKEN = 't'.repeat(64);
const SESSION = { sessionId: 'a'.repeat(32), secret: 'b'.repeat(64) };

let server: EgressTunnelServer;
const sockets: WebSocket[] = [];
beforeEach(async () => {
  server = await startEgressTunnel({ token: TOKEN });
});
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await server.close();
});

/** A computer behind the hub that answers every connection with one HTTP response. */
async function computer(session = SESSION, token = TOKEN) {
  const asked: { host: string; port: number }[] = [];
  const socket = new WebSocket(`ws://127.0.0.1:${server.hubPort}/`, {
    headers: { authorization: `Bearer ${token}` },
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'register', ...session })));
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (!isBinary) return resolve();
      const frame = decodeEgressFrame(data);
      if (!frame) return;
      if (frame.type === EGRESS_FRAME.open) {
        const destination = decodeEgressDestination(frame.payload);
        if (destination) asked.push(destination);
        socket.send(encodeEgressFrame(EGRESS_FRAME.opened, 0, frame.stream));
      }
      if (frame.type === EGRESS_FRAME.data && frame.payload.includes('\r\n\r\n')) {
        socket.send(
          encodeEgressFrame(
            EGRESS_FRAME.data,
            0,
            frame.stream,
            Buffer.from('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'),
          ),
        );
        socket.send(encodeEgressFrame(EGRESS_FRAME.close, 0, frame.stream, Buffer.from('done')));
      }
    });
  });
  return { socket, asked };
}

function browse(session: typeof SESSION | null, url = 'http://site.example/') {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port: server.proxyPort,
        path: url,
        agent: false,
        headers: session
          ? {
              'proxy-authorization': `Basic ${Buffer.from(`${session.sessionId}:${session.secret}`).toString('base64')}`,
            }
          : {},
      },
      (response) => {
        let body = '';
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

describe('the routed proxy', () => {
  it('opens the hub only to the control API’s token', async () => {
    await expect(computer(SESSION, 'x'.repeat(64))).rejects.toThrow(/401/);
  });

  it('carries a session’s request through its tunnel, by name, for its credentials only', async () => {
    const { asked } = await computer();
    expect(await browse(SESSION)).toEqual({ status: 200, body: 'ok' });
    expect(asked).toEqual([{ host: 'site.example', port: 80 }]);
    expect((await browse(null)).status).toBe(407);
    expect((await browse({ ...SESSION, secret: 'c'.repeat(64) })).status).toBe(407);
    expect((await browse({ ...SESSION, sessionId: 'd'.repeat(32) })).status).toBe(502);
    expect(asked).toHaveLength(1);
  });

  it('refuses local names, private literals and other ports without asking the computer', async () => {
    const { asked } = await computer();
    for (const url of [
      'http://localhost/',
      'http://10.0.0.1/',
      'http://169.254.169.254/',
      'http://site.example:8080/',
    ]) {
      expect((await browse(SESSION, url)).status, url).toBe(403);
    }
    expect(asked).toEqual([]);
  });

  it('reaches nothing once the tunnel closes', async () => {
    const { socket, asked } = await computer();
    socket.terminate();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await browse(SESSION)).status).toBe(502);
    expect(asked).toEqual([]);
  });

  it('cannot dial the internet itself', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../browser/egress-tunnel.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/\b(connect|createConnection)\s*\}\s*from\s*'node:(net|tls)'/);
    expect(source).not.toMatch(/import \{[^}]*\bconnect\b[^}]*\} from 'node:(net|tls)'/);
    expect(source).not.toMatch(/from 'node:(dns|tls|dgram|https)/);
  });
});
