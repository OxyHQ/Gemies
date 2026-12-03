/** A throwaway git repository for the checkpoint tests. */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function createRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gemies-checkpoint-')));
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: 'Person',
        GIT_AUTHOR_EMAIL: 'person@example.com',
        GIT_COMMITTER_NAME: 'Person',
        GIT_COMMITTER_EMAIL: 'person@example.com',
      },
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  git('init', '--quiet', '--initial-branch=main');
  write('.gitignore', 'ignored/\n');
  write('a.txt', 'one\n');
  write('src/b.txt', 'two\n');
  git('add', '--all');
  git('commit', '--quiet', '-m', 'first');
  return {
    dir,
    git,
    write,
    read: (path: string) => readFileSync(join(dir, path), 'utf8'),
    exists: (path: string) => existsSync(join(dir, path)),
    remove: (path: string) => rmSync(join(dir, path), { recursive: true, force: true }),
    destroy: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export type Repo = ReturnType<typeof createRepo>;
