/** The loopback door of a routed context: it adds the session's credentials, and only it holds them. */
import http from 'node:http';
import type net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RouteForwarder, startRouteForwarder } from '../browser/route-forwarder.js';

const session = { sessionId: 'a'.repeat(32), secret: 'b'.repeat(64) };
const expected = `Basic ${Buffer.from(`${session.sessionId}:${session.secret}`).toString('base64')}`;

let proxy: http.Server;
let forwarder: RouteForwarder;
const seen: (string | undefined)[] = [];
const targets: (string | undefined)[] = [];

beforeEach(async () => {
  seen.length = 0;
  targets.length = 0;
  proxy = http.createServer((request, response) => {
    seen.push(request.headers['proxy-authorization']);
    targets.push(request.url);
    response.writeHead(401, {
      'content-type': 'text/plain',
      'www-authenticate': 'Basic realm="site"',
    });
    response.end('challenged');
  });
  proxy.on('connect', (request, socket: net.Socket) => {
    seen.push(request.headers['proxy-authorization']);
    socket.end('HTTP/1.1 200 Connection Established\r\n\r\ntunnelled');
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  forwarder = await startRouteForwarder({
    host: '127.0.0.1',
    port: (proxy.address() as net.AddressInfo).port,
    session,
  });
});

afterEach(async () => {
  await forwarder.close();
  proxy.closeAllConnections();
  proxy.close();
});

const port = () => Number(new URL(forwarder.server).port);

describe('a routed context’s forwarder', () => {
  it('listens on loopback only and adds the credentials to a plain request', async () => {
    expect(forwarder.server).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const body = await new Promise<string>((resolve) => {
      http
        .request({ host: '127.0.0.1', port: port(), path: 'http://site.example/x' }, (response) => {
          let text = '';
          response.on('data', (chunk) => {
            text += chunk;
          });
          response.on('end', () => resolve(text));
        })
        .end();
    });
    expect(body).toBe('challenged');
    expect(targets).toEqual(['http://site.example/x']);
    expect(seen).toEqual([expected]);
  });

  it('adds them to a CONNECT, and passes the proxy’s answer back', async () => {
    const text = await new Promise<string>((resolve) => {
      const request = http.request({
        host: '127.0.0.1',
        port: port(),
        method: 'CONNECT',
        path: 'site.example:443',
      });
      request.on('connect', (_response, socket, head) => {
        let data = head.toString();
        socket.on('data', (chunk) => {
          data += chunk;
        });
        socket.on('end', () => resolve(data));
      });
      request.end();
    });
    expect(text).toBe('tunnelled');
    expect(seen).toEqual([expected]);
  });
});
