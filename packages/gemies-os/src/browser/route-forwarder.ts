/**
 * A routed context's own door to the routed proxy (ADR 0053), inside the browser container.
 *
 * The routed proxy wants the session's credentials, and Chromium must never hold them: Playwright
 * hands a context's proxy credentials to ANY authentication challenge, so a site answering
 * `401 WWW-Authenticate: Basic` would receive them. So the context is pointed at this listener on
 * loopback, with no credentials at all, and it adds them on the way to the proxy. One per routed
 * session, closed with its context.
 */
import { once } from 'node:events';
import { createServer, request as httpRequest, type OutgoingHttpHeaders } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { EgressSession } from '@gemies/os-protocol';

export interface RouteForwarder {
  /** The proxy URL the context is given. */
  server: string;
  close(): Promise<void>;
}

export async function startRouteForwarder(options: {
  host: string;
  port: number;
  session: EgressSession;
}): Promise<RouteForwarder> {
  const { host, port, session } = options;
  const authorization = `Basic ${Buffer.from(`${session.sessionId}:${session.secret}`).toString('base64')}`;
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  };

  const server = createServer((incoming, response) => {
    const headers: OutgoingHttpHeaders = { ...incoming.headers };
    delete headers['proxy-connection'];
    headers['proxy-authorization'] = authorization;
    const upstream = httpRequest(
      { host, port, method: incoming.method, path: incoming.url, headers, agent: false },
      (result) => {
        const responseHeaders = { ...result.headers };
        delete responseHeaders['proxy-authenticate'];
        try {
          response.writeHead(result.statusCode ?? 502, responseHeaders);
        } catch {
          response.destroy();
          result.destroy();
          return;
        }
        // A cut answer stays cut: never ended as though it were whole.
        result.on('error', () => response.destroy());
        result.on('aborted', () => response.destroy());
        result.pipe(response);
      },
    );
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    incoming.on('aborted', () => upstream.destroy());
    response.on('close', () => upstream.destroy());
    incoming.pipe(upstream);
  });

  server.on('connect', (request, client: Socket, head: Buffer) => {
    const upstream = connect({ host, port });
    track(upstream);
    client.on('error', () => client.destroy());
    upstream.on('error', () => client.destroy());
    upstream.on('close', () => client.end());
    client.on('close', () => upstream.destroy());
    upstream.once('connect', () => {
      upstream.write(
        `CONNECT ${request.url} HTTP/1.1\r\nHost: ${request.url}\r\nProxy-Authorization: ${authorization}\r\n\r\n`,
      );
      if (head.length) upstream.write(head);
      // The proxy's own answer (200, or the refusal) goes back to the browser as it is.
      upstream.pipe(client);
      client.pipe(upstream);
    });
  });
  server.on('connection', track);

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The route could not listen');
  return {
    server: `http://127.0.0.1:${address.port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
