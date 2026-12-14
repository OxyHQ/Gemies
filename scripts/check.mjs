#!/usr/bin/env bun
/**
 * `bun run check`: what CI's gate runs, on this machine, without writing a tracked file
 * (oxy docs/engineering/standards.md).
 *
 * CI splits the gate into parallel jobs, and this is their union in one order:
 * `Deploy Script Tests`, then `Lint & Test` and `Typecheck` from .github/workflows/ci.yml,
 * each calling the same root scripts (`lint`, `typecheck`, `test`) and validators.
 * A step added to one of those jobs is added here too.
 *
 * Not here, because they need what CI starts beside them: the Postgres suites
 * (`Integrations (Postgres)`, `API (Postgres)`: `test:pg`, `test:voice-routing`; see
 * their scripts for TEST_DATABASE_URL), the image builds and smoke tests, and the
 * reviewed-image action. Plus `Native parity` (native-parity.yml), the gate of a pull
 * request to `bloom`.
 *
 * `check:bloom-dom` compiles BloomUI views from a Bloom checkout: CI clones one, here
 * it is `BLOOM_CHECKOUT` or the `Bloom` folder beside this repository.
 *
 * It stops at the first failing step and names it.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const shellScripts = readdirSync('.github/scripts')
  .filter((name) => name.endsWith('.sh'))
  .map((name) => `.github/scripts/${name}`);

/** [name, command, ...args] */
const STEPS = [
  // Deploy Script Tests
  ['Deploy scripts parse', 'bash', '-n', ...shellScripts],
  ['Deploy transaction safeguards', 'bash', '.github/scripts/test-deploy-ecs-image.sh'],
  ['ECR platform digest', 'bash', '.github/scripts/test-resolve-ecr-platform-digest.sh'],
  ['Deploy scope decision', 'bash', '.github/scripts/test-deploy-scope.sh'],
  ['Static-asset gate can fail', 'node', '.github/scripts/test-check-static-assets.mjs'],
  ['Bun cache wiring', 'node', '.github/scripts/check-bun-cache-wiring.mjs'],
  ['Bun pin', 'node', 'scripts/check-bun-pin.mjs'],
  ['Bun pin gate can fail', 'node', '.github/scripts/test-check-bun-pin.mjs'],
  ['Workflow concurrency', 'node', '.github/scripts/check-workflow-concurrency.mjs'],
  ['Frontend Worker targets', 'node', '.github/scripts/check-frontend-worker-targets.mjs'],
  [
    'Voice peer network discovery',
    'python3',
    '-B',
    '-m',
    'unittest',
    'discover',
    '-s',
    '.github/scripts',
    '-p',
    'test_voice_peer_vpc.py',
  ],
  // Lint & Test
  ['doctor:oxy', 'bun', 'run', 'doctor:oxy'],
  ['i18n:check', 'bun', 'run', 'i18n:check'],
  ['API migration locks', 'bun', 'run', '--filter', '@alia/api', 'db:check-locks'],
  [
    'Integrations migration locks',
    'bun',
    'run',
    '--filter',
    '@alia/integrations',
    'db:check-locks',
  ],
  ['lint', 'bun', 'run', 'lint'],
  ['TS directive gate can fail', 'node', '.github/scripts/test-check-ts-directives.mjs'],
  // Typecheck
  ['typecheck', 'bun', 'run', 'typecheck'],
  // Lint & Test
  ['test', 'bun', 'run', 'test'],
  ['Compiled Bloom web views', 'bun', 'run', '--filter', '@gemies/sdk', 'check:bloom-dom'],
  ['SDK entry isolation', 'bun', 'run', '--filter', '@gemies/sdk', 'check:entries'],
  ['SDK entry types', 'bun', 'run', '--filter', '@gemies/sdk', 'check:entry-types'],
  ['Server SDK entry points', 'bun', 'run', '--filter', '@gemies/server', 'check:entrypoints'],
  // Typecheck
  ['Static assets', 'node', 'scripts/check-static-assets.mjs'],
  ['Model defaults', 'node', 'scripts/check-model-defaults.mjs'],
  ['Production chat canary', 'node', 'scripts/check-production-chat-canary.mjs'],
  ['Production chat canary gate', 'node', 'scripts/test-check-production-chat-canary.mjs'],
  ['Retired vocabulary', 'node', 'scripts/check-retired-vocabulary.mjs'],
  ['Dockerfile workspaces', 'node', 'scripts/check-dockerfile-workspaces.mjs'],
  // Native parity
  ['Native parity matrix', 'node', 'scripts/native-parity.mjs', '--check'],
];

for (const [name, command, ...args] of STEPS) {
  console.log(`\n=== check: ${name} ===`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) {
    const why = result.error ? `could not run ${command} (${result.error.code})` : 'failed';
    console.error(`\ncheck: "${name}" ${why}.`);
    process.exit(result.status || 1);
  }
}
console.log(`\ncheck: all ${STEPS.length} steps passed.`);
