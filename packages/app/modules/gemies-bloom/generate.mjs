// Run Bloom in the Gradle build directory. Its generated project never replaces the app's own.
import { run, toolchain } from './toolchain.mjs';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const [stage, cache, fonts] = process.argv.slice(2);
const { compiler, backend } = await toolchain(cache);

mkdirSync(stage, { recursive: true });
cpSync(path.join(root, 'Package.bloom'), path.join(stage, 'Package.bloom'));
const sources = path.join(stage, 'Sources');
rmSync(sources, { recursive: true, force: true });
cpSync(path.resolve(root, '../../../sdk/bloom/Sources'), sources, { recursive: true });
cpSync(
  createRequire(import.meta.url).resolve('@oxy.so/bloom/message-media/MessageLinkContent.bloom'),
  path.join(sources, 'ChatAttachments/MessageLinkContent.bloom'),
);
writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({ name: 'gemies-bloom-host', private: true }),
);
run(compiler, ['build', 'android', '--generate'], {
  cwd: stage,
  env: { ...process.env, BLOOM_NATIVE: backend },
});

// Host-owned slots draw author portraits and map grids inside the compiled views.
for (const module of ['ExchangePresentation', 'ChatAttachments'])
  run(backend, [
    'emit',
    '--target',
    'kotlin-compose',
    stage,
    '--module',
    module,
    '--out',
    path.join(stage, '.bloom/build/native/bloom-islands/android/src/main/kotlin'),
  ]);

// The Compose runtime looks up its variable face by this filename in Android assets.
const assets = path.join(stage, 'assets/fonts');
mkdirSync(assets, { recursive: true });
cpSync(path.join(fonts, 'InterVariable.ttf'), path.join(assets, 'Inter.ttf'));
cpSync(path.join(fonts, 'Inter-OFL.txt'), path.join(assets, 'Inter-OFL.txt'));
