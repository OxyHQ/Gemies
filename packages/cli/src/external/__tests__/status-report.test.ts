import { describe, expect, it } from 'vitest';
import { statusLines } from '../status-report.js';
import type { LiveStatus } from '../status-file.js';
import type { PairedAgent } from '../state.js';

/** The text of `gemies status`. */
const NOW = Date.parse('2026-12-03T10:10:00.000Z');
const at = (ms: number) => new Date(NOW - ms).toISOString();

const paired = (patch: Partial<PairedAgent> = {}): PairedAgent => ({
  agentId: 'a1',
  name: 'Codex · desk',
  cli: 'codex',
  apiBaseUrl: 'https://api.gemies.ai',
  credential: 'gxa_x',
  cwd: '/work',
  write: false,
  ...patch,
});

const live = (online: boolean, lastError?: { message: string; at: string }): LiveStatus => ({
  stale: null,
  status: {
    version: '1.7.0',
    pid: 99,
    startedAt: at(3_600_000),
    updatedAt: at(5000),
    agents: {
      a1: {
        name: 'Codex · desk',
        cli: 'codex',
        online,
        since: at(60_000),
        ...(lastError ? { lastError } : {}),
      },
    },
  },
});

describe('gemies status', () => {
  it('shows connection, access and the version of a healthy service', () => {
    const text = statusLines({
      manager: 'Installed: x — systemd: active',
      live: live(true),
      agents: [paired()],
      now: NOW,
    }).join('\n');
    expect(text).toContain(
      'Service status: connected — 1 of 1 agent(s) online (daemon 1.7.0, pid 99',
    );
    expect(text).toContain('Connection: online');
    expect(text).toContain('Access: read-only — pass --write to let it edit files');
  });

  it('shows what can edit per agent, and the last error of an offline one', () => {
    const text = statusLines({
      manager: 'Installed: x',
      live: live(false, {
        message: 'Gemies refused the connection: invalid_credential',
        at: at(120_000),
      }),
      agents: [paired({ write: true })],
      now: NOW,
    }).join('\n');
    expect(text).toContain('Connection: offline');
    expect(text).toContain(
      'Last error: Gemies refused the connection: invalid_credential (2m ago)',
    );
    expect(text).toContain('Access: can edit files in /work');
  });

  it('says whether it runs after a reboot, with the exact command when it does not', () => {
    const base = { manager: 'Installed: x', live: live(true), agents: [paired()], now: NOW };
    const yes = statusLines({ ...base, problems: [], lingerChecked: true }).join('\n');
    expect(yes).toContain('Runs after reboot: yes');
    const no = statusLines({
      ...base,
      problems: ['linger-disabled'],
      lingerChecked: true,
    }).join('\n');
    expect(no).toContain('Runs after reboot: no');
    expect(no).toContain('sudo loginctl enable-linger "$(id -un)"');
    expect(no).toContain('[linger-disabled]');
    // Not systemd: nothing to say about lingering, but a stopped service is still said.
    const stopped = statusLines({ ...base, problems: ['service-stopped'] }).join('\n');
    expect(stopped).not.toContain('Runs after reboot');
    expect(stopped).toContain('[service-stopped]');
  });

  it('lists an agent paired by Codea 3.x as needing reconnect, with the fix', () => {
    const { credential: _gone, ...legacy } = paired();
    const text = statusLines({
      manager: 'Installed: x',
      live: { status: null, stale: null },
      agents: [legacy],
      now: NOW,
    }).join('\n');
    expect(text).toContain('Needs reconnecting');
    expect(text).toContain('`gemies connect <code> --cli codex`');
    expect(text).not.toContain('Connection:');
  });

  it('says so when nothing is paired', () => {
    expect(
      statusLines({
        manager: 'Not installed',
        live: { status: null, stale: null },
        agents: [],
      }).join('\n'),
    ).toContain('No agent is paired on this machine.');
  });
});
