import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ENABLE_LINGER_COMMAND,
  formatServiceProblem,
  serviceManagerFor,
  type CommandResult,
  type RunCommand,
} from '../service.js';

/** Whether the Linux user service survives a reboot: lingering, asked again by `gemies status`. */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function manager(answers: Record<string, Partial<CommandResult>>) {
  const dir = mkdtempSync(join(tmpdir(), 'gemies-linger-'));
  dirs.push(dir);
  const run: RunCommand = async (command, args) => {
    const line = [command, ...args].join(' ');
    const answer = Object.entries(answers).find(([prefix]) => line.startsWith(prefix))?.[1];
    return { code: 0, stdout: '', stderr: '', ...answer };
  };
  return serviceManagerFor({
    platform: 'linux',
    run,
    env: {},
    dataDir: dir,
    pidFile: join(dir, 'daemon.pid'),
    errorLog: join(dir, 'err.log'),
  });
}

const systemd = { 'systemctl --user show-environment': { stdout: 'HOME=/home/ana\n' } };
const healthy = {
  ...systemd,
  'loginctl show-user': { stdout: 'yes\n' },
  'systemctl --user is-enabled': { stdout: 'enabled\n' },
  'systemctl --user is-active': { stdout: 'active\n' },
};

describe('service problems', () => {
  it('has none when the user manager, lingering and the unit are all fine', async () => {
    expect(await (await manager(healthy)).problems?.()).toEqual([]);
  });

  it('reports lingering off, and the command that fixes it is exact', async () => {
    const found = await (
      await manager({ ...healthy, 'loginctl show-user': { stdout: 'no\n' } })
    ).problems?.();
    expect(found).toEqual(['linger-disabled']);
    expect(formatServiceProblem('linger-disabled')).toContain(
      'sudo loginctl enable-linger "$(id -un)"',
    );
    expect(ENABLE_LINGER_COMMAND).toBe('sudo loginctl enable-linger "$(id -un)"');
  });

  it('reads the older `Linger=yes` output too', async () => {
    expect(
      await (
        await manager({ ...healthy, 'loginctl show-user': { stdout: 'Linger=yes\n' } })
      ).problems?.(),
    ).toEqual([]);
  });

  it('says lingering cannot be told when logind does not answer', async () => {
    expect(
      await (await manager({ ...healthy, 'loginctl show-user': { code: 1 } })).problems?.(),
    ).toEqual(['linger-unavailable']);
  });

  it('reports a unit that is disabled or stopped', async () => {
    const found = await (
      await manager({
        ...healthy,
        'systemctl --user is-enabled': { code: 1, stdout: 'disabled\n' },
        'systemctl --user is-active': { code: 3, stdout: 'inactive\n' },
      })
    ).problems?.();
    expect(found).toEqual(['service-disabled', 'service-stopped']);
  });

  it('reports an unreachable user manager without probing the unit', async () => {
    const found = await (
      await manager({ ...healthy, 'systemctl --user show-environment': { code: 1 } })
    ).problems?.();
    // A failed show-environment means no user systemd: this is the detached manager, which has none.
    expect(found).toBeUndefined();
  });

  it('every problem has a Gemies-voiced fix', () => {
    for (const problem of [
      'user-manager-unavailable',
      'linger-unavailable',
      'linger-disabled',
      'service-disabled',
      'service-stopped',
    ] as const) {
      const text = formatServiceProblem(problem);
      expect(text).toMatch(/gemies|Gemies|loginctl|systemctl/);
      expect(text.toLowerCase()).not.toContain('codea');
    }
  });
});
