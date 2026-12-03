// Run Bloom in the Gradle build directory. Its generated project never replaces the app's own.
import { run, toolchain } from './toolchain.mjs';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const [stage, cache, fonts] = process.argv.slice(2);
const { compiler, backend } = await toolchain(cache);

mkdirSync(stage, { recursive: true });
cpSync(path.join(root, 'Package.bloom'), path.join(stage, 'Package.bloom'));
const sources = path.join(stage, 'Sources');
rmSync(sources, { recursive: true, force: true });
cpSync(path.resolve(root, '../../../sdk/bloom/Sources'), sources, { recursive: true });
cpSync(path.resolve(root, '../../bloom/Sources'), sources, { recursive: true });
for (const name of [
  'MemorySettings',
  'ProactiveSettings',
  'PersonalizationSettings',
  'GeneralSettings',
]) {
  const target = path.join(sources, name);
  mkdirSync(target, { recursive: true });
  cpSync(
    path.resolve(root, `../../src/features/settings/ui/${name}.bloom`),
    path.join(target, `${name}.bloom`),
  );
}
for (const name of ['DevicesOverview', 'DeviceDetails']) {
  const target = path.join(sources, name);
  mkdirSync(target, { recursive: true });
  cpSync(
    path.resolve(root, `../../src/features/connections/ui/${name}.bloom`),
    path.join(target, `${name}.bloom`),
  );
}
writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({ name: 'gemies-bloom-host', private: true }),
);
run(compiler, ['build', 'android', '--generate'], {
  cwd: stage,
  env: { ...process.env, BLOOM_NATIVE: backend },
});
// These typed layouts accept Fabric views and have their own adapters on both platforms.
run(backend, [
  'emit',
  '--target',
  'kotlin-compose',
  '--library',
  '--module',
  'DevicesOverview,DeviceDetails,ProactiveSettings,PersonalizationSettings,GeneralSettings',
  stage,
  '--out',
  path.join(stage, '.bloom/build/native/bloom-islands/android/src/main/kotlin'),
]);

// The Compose runtime looks up its variable face by this filename in Android assets.
const assets = path.join(stage, 'assets/fonts');
mkdirSync(assets, { recursive: true });
cpSync(path.join(fonts, 'InterVariable.ttf'), path.join(assets, 'Inter.ttf'));
cpSync(path.join(fonts, 'Inter-OFL.txt'), path.join(assets, 'Inter-OFL.txt'));
