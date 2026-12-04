// Run Bloom in the Gradle build directory. Its generated project never replaces the app's own.
import { run, toolchain } from './toolchain.mjs';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const [stage, cache, fonts] = process.argv.slice(2);
const { compiler, backend } = await toolchain(cache);

mkdirSync(stage, { recursive: true });
cpSync(path.join(root, 'Package.bloom'), path.join(stage, 'Package.bloom'));
const sources = path.join(stage, 'Sources');
rmSync(sources, { recursive: true, force: true });
const sdkSources = path.resolve(root, '../../../sdk/bloom/Sources');
const appSources = path.resolve(root, '../../bloom/Sources');
cpSync(sdkSources, sources, { recursive: true, dereference: true });
for (const name of readdirSync(appSources)) {
  const appModule = path.join(appSources, name);
  const sdkModule = path.join(sdkSources, name);
  if (existsSync(sdkModule)) {
    if (realpathSync(appModule) === realpathSync(sdkModule)) continue;
    throw new Error(`Two different Bloom modules are named ${name} in the app and SDK.`);
  }
  cpSync(appModule, path.join(sources, name), { recursive: true, dereference: true });
}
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
// The pinned compiler predates embedded header glass. Keep older generated runtimes source-compatible
// until Gemies consumes Bloom's in-page PageHeader. New backends use their native implementation.
const ui = path.join(
  stage,
  '.bloom/build/native/bloom-islands/android/src/main/kotlin/so/oxy/bloom/ui',
);
const chrome = readFileSync(path.join(ui, 'Chrome.kt'), 'utf8');
const headerCompat = path.join(ui, 'InPageHeaderCompat.kt');
const headerSignature = chrome.match(/fun PageHeader\([\s\S]*?\n\) \{/u)?.[0];
if (headerSignature?.includes('inPage: Boolean')) {
  rmSync(headerCompat, { force: true });
} else {
  writeFileSync(
    headerCompat,
    `package so.oxy.bloom.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider

@Composable
fun PageHeader(title: String, inPage: Boolean, toolbar: @Composable () -> Unit) {
  PageHeader(title = title, toolbar = {
    CompositionLocalProvider(LocalFloatingRegion provides !inPage, content = toolbar)
  })
}
`,
  );
}
// These typed layouts accept Fabric views and have their own adapters on both platforms.
run(backend, [
  'emit',
  '--target',
  'kotlin-compose',
  '--library',
  '--module',
  'AliaCaption,AliaNativeControl,DevicesOverview,DeviceDetails,ProactiveSettings,PersonalizationSettings,GeneralSettings,LocalModelsSettings',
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
