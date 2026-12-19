#!/usr/bin/env bun
/**
 * The fast checks, on the developer's own machine, before a push leaves it. A push
 * that fails one never reaches GitHub, so it never becomes a pull request, takes
 * no CI slot and expels no merge-queue entry (docs/engineering/pre-push-verify.md).
 *
 * It is the FIRST filter, not the gate: CI still runs everything, because a hook
 * can be skipped and differs per machine. It runs only what costs seconds and
 * needs no database (the only network call, the pull request's base, may fail).
 *
 *   git push                         git runs it (core.hooksPath = .githooks)
 *   bun scripts/pre-push.mjs --all   by hand, against the branch's base (see baseFor)
 *   OXY_SKIP_PRE_PUSH=1 git push     skip it, once
 *
 * What it runs: Biome on the files the push changes, then the repo's own
 * `verify:fast` package script when it defines one (put the repo's fast guards
 * there), then the secret scan when the repo has `scripts/check-secret-scan.mjs`.
 *
 * It FAILS CLOSED when a check fails, and when this worktree has no Biome of its
 * own (`bun install --frozen-lockfile` was never run here). An unreachable base or
 * an unexpected error lets the push through with a warning.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const ZERO = /^0+$/;
const BIOME_FILES = /\.(m?[jt]sx?|jsonc?|css)$/;
/**
 * The repo's own Biome: the `@biomejs/biome` the root package.json pins, as `bun install` puts it
 * in node_modules. Never `bunx biome`: where node_modules has no Biome, bunx runs an unrelated npm
 * package named `biome`. Nor is there a fallback: the real Biome cannot check this repo without
 * node_modules either (biome.jsonc extends `@oxy.so/doctor/biome`).
 */
export const BIOME = 'node_modules/.bin/biome';
export const INSTALL = 'bun install --frozen-lockfile';
const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const git = (args, cwd) => run('git', args, { cwd });

function packageScripts() {
  try {
    return JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {};
  } catch {
    return {};
  }
}

/** The checks, each with the changed files that make it relevant. */
export function buildChecks(scripts, hasFile = existsSync) {
  const checks = [
    {
      name: 'Biome (changed files)',
      // Without it the check fails, never skips (`unmet`).
      requires: BIOME,
      when: (files) => files.some((f) => BIOME_FILES.test(f)),
      command: (files) => [
        BIOME,
        [
          'check',
          '--no-errors-on-unmatched',
          '--files-ignore-unknown=true',
          ...files.filter((f) => BIOME_FILES.test(f)),
        ],
      ],
    },
  ];
  if (scripts['verify:fast']) {
    checks.push({
      name: 'verify:fast',
      when: () => true,
      command: () => ['bun', ['run', 'verify:fast']],
    });
  }
  if (hasFile('scripts/check-secret-scan.mjs')) {
    checks.push({
      name: 'Secret scan',
      when: () => true,
      command: () => ['bun', ['scripts/check-secret-scan.mjs']],
    });
  }
  // The Bloom app against the Bloom and oxy commits it pins (packages/native/pins/), as the beta deploy builds it
  // (deploy-web-beta.yml), never against the shared checkouts beside this one or node_modules. When
  // the push changes what the Android app is built from, its Kotlin is compiled too (`--android`,
  // where the Android toolchain is installed), as android-kotlin-bloom.yml does, and the line it
  // prints says so. The script never skips: a missing toolchain fails it.
  if (hasFile('scripts/check-bloom-against-origin.sh') && hasFile('packages/native/bloom.json')) {
    checks.push({
      name: 'Bloom app against its Bloom pin and origin',
      title: (files) =>
        files.some(reachesAndroid)
          ? 'Bloom app and its Android Kotlin against its Bloom pin and origin'
          : 'Bloom app against its Bloom pin and origin (web only: no Android source changed)',
      when: (files) =>
        files.some((f) => f.startsWith('packages/native/') || f.startsWith('packages/sdk/bloom/')),
      command: (files) => [
        'bash',
        [
          'scripts/check-bloom-against-origin.sh',
          '--hook',
          ...(files.some(reachesAndroid) ? ['--android'] : []),
        ],
      ],
    });
  }
  // The parity matrix's evidence still names views that exist (scripts/native-parity/check.sh says why), when the push
  // reaches the app, the SDK's Bloom package or the matrix.
  if (hasFile('scripts/native-parity/check.sh')) {
    checks.push({
      name: 'Native parity matrix',
      when: (files) =>
        files.some(
          (f) =>
            f.startsWith('packages/native/') ||
            f.startsWith('packages/sdk/bloom/') ||
            f.startsWith('docs/native-parity') ||
            f.startsWith('scripts/native-parity'),
        ),
      command: () => ['bash', ['scripts/native-parity/check.sh']],
    });
  }
  return checks;
}

/**
 * Whether a changed file reaches the Android app's build: the app's sources and the SDK's Bloom
 * package (not a web-only alternative, `X.web.bloom`, nor a test), the app's manifest and assets.
 */
export function reachesAndroid(file) {
  if (!file.startsWith('packages/native/') && !file.startsWith('packages/sdk/bloom/')) return false;
  if (/\.(web|test)\.bloom$/.test(file)) return false;
  if (/\.mdx?$/.test(file)) return false;
  return true;
}

/** Why a check cannot run in this worktree, or null when it can. */
export function unmet(check, hasFile = existsSync) {
  if (!check.requires || hasFile(check.requires)) return null;
  return `${check.requires} is missing: this worktree has no node_modules. Run \`${INSTALL}\` here.`;
}

/** `[{ localSha, remoteSha }]` for the branches this push updates. */
export function pushedRefs(stdin) {
  const out = [];
  for (const line of stdin.split('\n')) {
    const [localRef, localSha, , remoteSha] = line.trim().split(/\s+/);
    // `git push origin HEAD` hands the hook `HEAD`, not `refs/heads/<name>`.
    const isBranch = localRef === 'HEAD' || localRef?.startsWith('refs/heads/');
    if (!isBranch || !localSha || ZERO.test(localSha)) continue;
    out.push({ localSha, remoteSha: remoteSha ?? '0' });
  }
  return out;
}

/** Where a merge-base with `ref` is, or null when `ref` is unknown here. */
function mergeBase(sha, ref, cwd) {
  const r = git(['merge-base', sha, ref], cwd);
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** The base branch of the open pull request for `branch`, or null (no `gh`, no network, no PR). */
function prBaseRef(branch, cwd) {
  if (!branch) return null;
  const r = run('gh', ['pr', 'view', branch, '--json', 'baseRefName', '-q', '.baseRefName'], {
    cwd,
    timeout: 10_000,
  });
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name ? `origin/${name}` : null;
}

/** The repo's long-lived lines a branch can be cut from: the default branch, main, master, bloom, release/*. */
export const LINE = /^refs\/remotes\/origin\/(HEAD|main|master|bloom|release\/.+)$/;

/**
 * The commit a push is compared with, so the checks see only what it changes. A branch the
 * remote has: its remote sha (only the new commits). A new one: the merge-base with the
 * branch's real base, never assumed to be the default branch (a branch cut from bloom compared
 * with main would carry all of bloom's changes): its upstream, else its open pull request's
 * base, else the long-lived line whose merge-base is nearest the pushed commit.
 */
export function baseFor({ localSha, remoteSha }, { cwd, prBase = prBaseRef } = {}) {
  if (remoteSha && !ZERO.test(remoteSha) && git(['cat-file', '-e', remoteSha], cwd).status === 0) {
    return remoteSha;
  }
  const upstream = git(['rev-parse', '--symbolic-full-name', '@{upstream}'], cwd).stdout.trim();
  const fromUpstream = upstream && mergeBase(localSha, upstream, cwd);
  if (fromUpstream) return fromUpstream;

  const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], cwd).stdout.trim();
  const pr = prBase(branch, cwd);
  const fromPr = pr && mergeBase(localSha, pr, cwd);
  if (fromPr) return fromPr;

  const lines = git(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin/'], cwd)
    .stdout.split('\n')
    .filter((ref) => LINE.test(ref));
  let nearest = null;
  for (const ref of lines) {
    const mb = mergeBase(localSha, ref, cwd);
    if (!mb) continue;
    const ahead = Number(git(['rev-list', '--count', `${mb}..${localSha}`], cwd).stdout.trim());
    if (!nearest || ahead < nearest.ahead) nearest = { mb, ahead };
  }
  return nearest?.mb ?? null;
}

function changedFiles(base, head) {
  const r = git(['diff', '--name-only', '--diff-filter=ACMR', base, head]);
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : null;
}

function main() {
  const args = process.argv.slice(2);
  if (process.env.OXY_SKIP_PRE_PUSH === '1' || process.env.CI) return 0;

  const head = git(['rev-parse', 'HEAD']).stdout.trim();
  let refs;
  if (args.includes('--all')) {
    refs = [{ localSha: head, remoteSha: '0' }];
  } else {
    let stdin = '';
    try {
      stdin = readFileSync(0, 'utf8');
    } catch {}
    refs = pushedRefs(stdin);
  }
  if (refs.length === 0) return 0;

  const files = new Set();
  for (const ref of refs) {
    // The checks read the working tree, so they only speak for the commit that
    // is checked out. Pushing another branch from here is not checked.
    if (ref.localSha !== head) {
      console.warn('pre-push: not checking a branch that is not checked out.');
      continue;
    }
    const base = baseFor(ref);
    if (!base) {
      console.warn('pre-push: no base to compare with (fetch origin); skipping.');
      continue;
    }
    for (const f of changedFiles(base, ref.localSha) ?? []) files.add(f);
  }
  if (files.size === 0) return 0;

  const list = [...files];
  const failed = [];
  for (const check of buildChecks(packageScripts())) {
    if (!check.when(list)) continue;
    const name = check.title?.(list) ?? check.name;
    const missing = unmet(check);
    if (missing) {
      failed.push(name);
      console.error(`  FAIL ${name}: ${missing}`);
      continue;
    }
    const [cmd, cmdArgs] = check.command(list);
    const started = Date.now();
    const result = run(cmd, cmdArgs);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.error && check.requires) {
      failed.push(name);
      console.error(
        `  FAIL ${name}: cannot run ${cmd} (${result.error.code}); run \`${INSTALL}\` here.`,
      );
      continue;
    }
    if (result.error) {
      console.warn(`pre-push: ${name}: cannot run ${cmd} (${result.error.code}); skipped.`);
      continue;
    }
    if (result.status === 0) {
      console.log(`  ok   ${name} (${seconds}s)`);
    } else {
      failed.push(name);
      console.error(`  FAIL ${name} (${seconds}s)`);
      console.error(`${result.stdout}${result.stderr}`.trim().split('\n').slice(-25).join('\n'));
    }
  }

  if (failed.length > 0) {
    console.error(
      `\npre-push: ${failed.length} check(s) failed, nothing was pushed: ${failed.join(', ')}.\n` +
        'Fix them, or push anyway once with OXY_SKIP_PRE_PUSH=1 git push (CI runs them all again).',
    );
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exit(main());
