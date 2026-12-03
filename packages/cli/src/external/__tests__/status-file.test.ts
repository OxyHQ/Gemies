import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createStatusReporter,
  liveStatus,
  readStatusFile,
  serviceLine,
  STALE_AFTER_MS,
  waitForOnline,
  writeStatusFile,
  type ServiceStatus,
} from '../status-file.js';

/**
 * The status file the running service writes and `connect` / `status` read: what is written, when a
 * reader must not believe it, and what `connect` waits for.
 */
const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gemies-status-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.parse('2026-12-03T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const status = (patch: Partial<ServiceStatus> = {}): ServiceStatus => ({
  version: '1.7.0',
  pid: 4242,
  startedAt: iso(T0),
  updatedAt: iso(T0),
  agents: {
    a1: { name: 'Codex · desk', cli: 'codex', online: true, since: iso(T0) },
  },
  ...patch,
});

describe('the file', () => {
  it('is written atomically, readable by its owner only, and read back', () => {
    const path = join(scratch(), 'sub', 'status.json');
    writeStatusFile(path, status());
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(path, '..'))).toEqual(['status.json']);
    expect(readStatusFile(path)).toEqual(status());
  });

  it('reads as nothing when missing or not a status', () => {
    const dir = scratch();
    expect(readStatusFile(join(dir, 'none.json'))).toBeNull();
    writeFileSync(join(dir, 'bad.json'), '{"pid": "x"}');
    expect(readStatusFile(join(dir, 'bad.json'))).toBeNull();
    writeFileSync(join(dir, 'torn.json'), '{"pid": 1, ');
    expect(readStatusFile(join(dir, 'torn.json'))).toBeNull();
  });
});

describe('never reporting a dead service as connected', () => {
  const path = () => {
    const file = join(scratch(), 'status.json');
    writeStatusFile(file, status());
    return file;
  };

  it('believes a live pid with a recent heartbeat', () => {
    const live = liveStatus(path(), { now: T0 + 10_000, isAlive: () => true });
    expect(live.stale).toBeNull();
    expect(live.status?.agents.a1?.online).toBe(true);
    expect(serviceLine(live, T0 + 10_000)).toContain('connected — 1 of 1 agent(s) online');
  });

  it('counts a pid that is gone as offline, whatever the file says', () => {
    const live = liveStatus(path(), { now: T0 + 1000, isAlive: () => false });
    expect(live.stale).toBe('process-gone');
    expect(live.status?.agents.a1?.online).toBe(false);
    expect(serviceLine(live, T0 + 1000)).toMatch(
      /offline — the daemon \(pid 4242\) is not running/,
    );
  });

  it('counts a file nobody rewrote for ~90 s as offline', () => {
    const live = liveStatus(path(), { now: T0 + STALE_AFTER_MS + 1, isAlive: () => true });
    expect(live.stale).toBe('no-heartbeat');
    expect(live.status?.agents.a1?.online).toBe(false);
    expect(serviceLine(live, T0 + STALE_AFTER_MS + 1)).toContain('no heartbeat');
  });

  it('says so when there is no file yet', () => {
    expect(serviceLine({ status: null, stale: null })).toContain('no report yet');
  });
});

describe('the reporter', () => {
  function make() {
    const writes: ServiceStatus[] = [];
    let clock = T0;
    const reporter = createStatusReporter({
      path: '/unused',
      version: '1.7.0',
      pid: 7,
      now: () => clock,
      write: (_path, written) => writes.push(written),
    });
    return {
      writes,
      reporter,
      last: () => writes[writes.length - 1] as ServiceStatus,
      tick: (ms: number) => {
        clock += ms;
      },
    };
  }

  it('follows connect, an error, a disconnect, a reconnect and a revocation', () => {
    const { reporter, last, tick } = make();
    reporter.track({ agentId: 'a1', name: 'Codex · desk', cli: 'codex' });
    expect(last().agents.a1).toMatchObject({ online: false });
    expect(last()).toMatchObject({ pid: 7, version: '1.7.0', startedAt: iso(T0) });

    tick(1000);
    reporter.event('a1', { type: 'connected' });
    expect(last().agents.a1).toMatchObject({ online: true, since: iso(T0 + 1000) });

    tick(1000);
    reporter.event('a1', { type: 'disconnected' });
    reporter.event('a1', { type: 'error', message: 'Could not reach Gemies' });
    expect(last().agents.a1).toMatchObject({
      online: false,
      lastError: { message: 'Could not reach Gemies', at: iso(T0 + 2000) },
    });

    tick(1000);
    reporter.event('a1', { type: 'connected' });
    expect(last().agents.a1?.online).toBe(true);

    reporter.event('a1', { type: 'revoked' });
    expect(last().agents.a1).toMatchObject({ online: false, gone: 'revoked' });
    expect(last().updatedAt).toBe(iso(T0 + 3000));
  });

  it('ignores events for an agent it was never told about, and marks all offline when it stops', () => {
    const { reporter, writes, last } = make();
    reporter.event('ghost', { type: 'connected' });
    expect(writes).toHaveLength(0);
    reporter.track({ agentId: 'a1', name: 'X', cli: 'claude' });
    reporter.event('a1', { type: 'connected' });
    reporter.stop();
    expect(last().agents.a1?.online).toBe(false);
  });
});

describe('what connect waits for', () => {
  /** A clock the poll loop advances by sleeping. */
  function clock() {
    let now = T0 + 5000;
    return {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
      },
    };
  }

  it('returns once the service started after the install reports the agent online', async () => {
    const path = join(scratch(), 'status.json');
    const c = clock();
    let polls = 0;
    const result = await waitForOnline({
      path,
      agentIds: ['a1'],
      since: T0,
      timeoutMs: 45_000,
      ...c,
      isAlive: () => true,
      sleep: async (ms) => {
        await c.sleep(ms);
        if (++polls === 2) writeStatusFile(path, status({ updatedAt: iso(c.now()) }));
      },
    });
    expect(result.online).toEqual(['a1']);
    expect(result.missing).toEqual([]);
    expect(polls).toBe(2);
  });

  it('does not take the previous daemon’s file for this one’s', async () => {
    const path = join(scratch(), 'status.json');
    writeStatusFile(path, status({ startedAt: iso(T0 - 60_000), updatedAt: iso(T0 + 4000) }));
    const result = await waitForOnline({
      path,
      agentIds: ['a1'],
      since: T0,
      timeoutMs: 3000,
      ...clock(),
      isAlive: () => true,
    });
    expect(result.online).toEqual([]);
    expect(result.missing).toEqual([{ agentId: 'a1', status: null }]);
  });

  it('gives back the last error of an agent that never connected, and times out', async () => {
    const path = join(scratch(), 'status.json');
    writeStatusFile(
      path,
      status({
        updatedAt: iso(T0 + 4000),
        agents: {
          a1: {
            name: 'Codex · desk',
            cli: 'codex',
            online: false,
            since: iso(T0),
            lastError: { message: 'Could not reach Gemies', at: iso(T0 + 3000) },
          },
        },
      }),
    );
    const result = await waitForOnline({
      path,
      agentIds: ['a1'],
      since: T0,
      timeoutMs: 2000,
      ...clock(),
      isAlive: () => true,
    });
    expect(result.online).toEqual([]);
    expect(result.missing[0]?.status?.lastError?.message).toBe('Could not reach Gemies');
  });

  it('stops waiting for an agent that was removed or replaced', async () => {
    const path = join(scratch(), 'status.json');
    writeStatusFile(
      path,
      status({
        updatedAt: iso(T0 + 4000),
        agents: {
          a1: { name: 'X', cli: 'codex', online: false, since: iso(T0), gone: 'revoked' },
        },
      }),
    );
    const c = clock();
    const result = await waitForOnline({
      path,
      agentIds: ['a1'],
      since: T0,
      timeoutMs: 45_000,
      ...c,
      isAlive: () => true,
    });
    expect(result.missing[0]?.status?.gone).toBe('revoked');
    expect(c.now()).toBe(T0 + 5000);
  });

  it('does not report a crashed service as connected', async () => {
    const path = join(scratch(), 'status.json');
    writeStatusFile(path, status({ updatedAt: iso(T0 + 4000) }));
    const result = await waitForOnline({
      path,
      agentIds: ['a1'],
      since: T0,
      timeoutMs: 1500,
      ...clock(),
      isAlive: () => false,
    });
    expect(result.online).toEqual([]);
  });
});
