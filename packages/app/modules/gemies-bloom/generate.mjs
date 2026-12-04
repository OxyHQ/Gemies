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
  'LocalModelsSettings',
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
  'DevicesOverview,DeviceDetails,ProactiveSettings,PersonalizationSettings,GeneralSettings,LocalModelsSettings',
  stage,
  '--out',
  path.join(stage, '.bloom/build/native/bloom-islands/android/src/main/kotlin'),
]);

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

// The Compose runtime resolves its UI face and both cuts of its display face from Android assets.
const assets = path.join(stage, 'assets/fonts');
mkdirSync(assets, { recursive: true });
cpSync(path.join(fonts, 'InterVariable.ttf'), path.join(assets, 'Inter.ttf'));
for (const filename of ['Inter-OFL.txt', 'BlomusModernus-Regular.ttf', 'BlomusModernus-Bold.ttf']) {
  cpSync(path.join(fonts, filename), path.join(assets, filename));
}
