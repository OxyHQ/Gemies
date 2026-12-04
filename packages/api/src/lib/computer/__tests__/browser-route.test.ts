/**
 * Which way a browser session leaves (ADR 0053): only the owner's own gemie is ever routed, a session
 * keeps its route, and an unreachable computer means no browser rather than this host's address.
 */
import { describe, expect, it, vi } from 'vitest';
import { EgressUnavailableError } from '../../external-agents/egress-carrier.js';
import { browserEgressUser } from '../computer-actor.js';
import { type BrowserRouteDependencies, openBrowser } from '../browser-route.js';
import { clientDouble } from './client-double.js';

const ACTOR = 'agent:g1:user:u1';

function deps(over: Partial<BrowserRouteDependencies> = {}): BrowserRouteDependencies {
  return {
    activeComputer: vi.fn(async () => 'desk'),
    carriers: vi.fn(async () => ['desk-codex', 'desk-claude']),
    readiness: vi.fn(async (id: string) => ({ online: true, allowed: id === 'desk-claude' })),
    attach: vi.fn(async () => undefined),
    ...over,
  };
}

const open = (
  client: ReturnType<typeof clientDouble>,
  d: BrowserRouteDependencies,
  egressUserId: string | null = 'u1',
) =>
  openBrowser(
    { client, actorId: ACTOR, egressUserId, url: 'https://example.com/', by: 'agent' },
    d,
  );

const closed = async () => ({
  state: 'closed' as const,
  url: '',
  title: '',
  controller: 'agent' as const,
  pendingDownloads: 0,
  lastActiveAt: null,
});

describe('whose setting applies', () => {
  it('is the person’s only for their own gemie', () => {
    expect(browserEgressUser({ agent: { ownerOxyAccountId: 'u1' }, oxyUserId: 'u1' })).toBe('u1');
    expect(
      browserEgressUser({ agent: { ownerOxyAccountId: 'someone' }, oxyUserId: 'u1' }),
    ).toBeNull();
    expect(browserEgressUser({ agent: { ownerOxyAccountId: null }, oxyUserId: 'u1' })).toBeNull();
  });

  it('routes nothing for somebody else’s gemie, whatever the setting', async () => {
    const client = clientDouble();
    const d = deps();
    await open(client, d, null);
    expect(d.activeComputer).not.toHaveBeenCalled();
    expect(client.browserOpen).toHaveBeenCalledWith(ACTOR, 'https://example.com/', 'agent');
  });
});

describe('with routing off', () => {
  it('opens directly, as before', async () => {
    const client = clientDouble();
    const d = deps({ activeComputer: async () => undefined });
    await open(client, d);
    expect(client.browserOpen).toHaveBeenCalledWith(ACTOR, 'https://example.com/', 'agent');
    expect(d.attach).not.toHaveBeenCalled();
  });
});

describe('with routing on', () => {
  it('mints this session’s credentials, attaches a carrier that allows it, then opens', async () => {
    const client = clientDouble();
    vi.mocked(client.browserStatus).mockImplementation(closed);
    const d = deps();
    await open(client, d);
    await open(client, d);

    const [first, second] = vi.mocked(d.attach).mock.calls;
    expect(first?.[0]).toBe('desk-claude');
    expect(first?.[1]).toMatchObject({ userId: 'u1', actorId: ACTOR });
    const session = first?.[1].session;
    expect(session?.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(session?.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(second?.[1].session.secret).not.toBe(session?.secret);
    expect(client.browserOpen).toHaveBeenNthCalledWith(
      1,
      ACTOR,
      'https://example.com/',
      'agent',
      session,
    );
  });

  it.each([
    ['the computer is offline', { online: false, allowed: false }, /not connected/],
    ['the computer has not allowed it', { online: true, allowed: false }, /gemies egress on/],
  ])('opens no browser when %s: never the host’s own address', async (_, readiness, message) => {
    const client = clientDouble();
    vi.mocked(client.browserStatus).mockImplementation(closed);
    await expect(open(client, deps({ readiness: async () => readiness }))).rejects.toMatchObject({
      code: 'egress_unavailable',
      message: expect.stringMatching(message),
    });
    expect(client.browserOpen).not.toHaveBeenCalled();
  });

  it('opens no browser when the tunnel cannot be set up', async () => {
    const client = clientDouble();
    vi.mocked(client.browserStatus).mockImplementation(closed);
    await expect(
      open(
        client,
        deps({
          attach: async () => {
            throw new EgressUnavailableError('limit');
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'egress_unavailable' });
    expect(client.browserOpen).not.toHaveBeenCalled();
  });

  it.each([
    ['computer_lost' as const, 'browser_route_lost'],
    ['direct' as const, 'browser_route_changed'],
  ])('never moves an open %s session to another route', async (route, code) => {
    const client = clientDouble();
    vi.mocked(client.browserStatus).mockImplementation(async () => ({
      ...(await closed()),
      state: 'open',
      route,
    }));
    const d = deps();
    await expect(open(client, d)).rejects.toMatchObject({ code });
    expect(d.attach).not.toHaveBeenCalled();
    expect(client.browserOpen).not.toHaveBeenCalled();
  });

  it('keeps using the routed session that is open', async () => {
    const client = clientDouble();
    vi.mocked(client.browserStatus).mockImplementation(async () => ({
      ...(await closed()),
      state: 'open',
      route: 'computer',
    }));
    const d = deps();
    await open(client, d);
    expect(d.attach).not.toHaveBeenCalled();
    expect(client.browserOpen).toHaveBeenCalledWith(ACTOR, 'https://example.com/', 'agent', 'keep');
  });
});
