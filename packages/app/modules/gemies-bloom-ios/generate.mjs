import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, toolchain } from '../gemies-bloom/toolchain.mjs';

const revision = '5239f4a24da1906fd72f9891af54363c250cd5fd';
const root = path.dirname(fileURLToPath(import.meta.url));
const sdk = path.resolve(root, '../../../sdk');
const build = path.join(root, 'build');
const hash = createHash('sha256')
  .update(revision)
  .update(readFileSync(fileURLToPath(import.meta.url)));
const hostSpec = 'BloomIslandViewNativeComponent.ts';
// Package.bloom is the mobile app's adoption manifest. Only stage surfaces supported in this binary.
const inputs = new Map([['Package.bloom', path.resolve(root, '../gemies-bloom/Package.bloom')]]);
for (const name of [
  'MemorySettings',
  'ProactiveSettings',
  'PersonalizationSettings',
  'GeneralSettings',
  'LocalModelsSettings',
]) {
  inputs.set(
    `Sources/${name}/${name}.bloom`,
    path.resolve(root, `../../src/features/settings/ui/${name}.bloom`),
  );
}
for (const name of ['DevicesOverview', 'DeviceDetails']) {
  inputs.set(
    `Sources/${name}/${name}.bloom`,
    path.resolve(root, `../../src/features/connections/ui/${name}.bloom`),
  );
}
const surfaces = [
  path.join(sdk, 'bloom/Sources/ComposerPowerControl'),
  path.join(sdk, 'bloom/Sources/ComposerSuggestions'),
  path.join(sdk, 'bloom/Sources/AliaCaption'),
  path.join(sdk, 'bloom/Sources/AliaNativeControl'),
  path.join(sdk, 'bloom/Sources/AliaSheetToolbarActions'),
  path.join(sdk, 'bloom/Sources/WelcomeDeck'),
  path.join(sdk, 'bloom/Sources/GroupWelcome'),
  path.join(sdk, 'bloom/Sources/Questions'),
  path.join(sdk, 'bloom/Sources/ChatTranscript'),
  path.join(sdk, 'bloom/Sources/GemieCallBody'),
  path.join(sdk, 'bloom/Sources/ExchangePresentation'),
  path.join(sdk, 'bloom/Sources/ChatAttachments'),
  path.resolve(root, '../../bloom/Sources/SkillImport'),
];
for (const directory of surfaces) {
  const name = path.basename(directory);
  const files = readdirSync(directory, { recursive: true })
    .filter((file) => file.endsWith('.bloom'))
    .sort();
  for (const file of files)
    inputs.set(path.join('Sources', name, file), path.join(directory, file));
}
for (const [relative, source] of inputs)
  hash.update(relative).update('\0').update(readFileSync(source));
if (process.env.BLOOM_NATIVE) {
  const binary = statSync(process.env.BLOOM_NATIVE);
  hash.update(process.env.BLOOM_NATIVE).update(String(binary.mtimeMs)).update(String(binary.size));
}
const artifact = hash.digest('hex');
const output = path.join(build, artifact);
mkdirSync(build, { recursive: true });

if (!existsSync(output)) {
  const { backend } = await toolchain(path.join(build, 'toolchain'), revision);
  const stage = mkdtempSync(path.join(build, 'generate-'));
  try {
    const source = path.join(stage, 'source');
    const generated = path.join(stage, 'package');
    for (const [relative, input] of inputs) {
      const file = path.join(source, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      copyFileSync(input, file);
    }
    run(backend, ['emit', '--target', 'swiftui', source, '--swift-package', generated]);
    try {
      renameSync(generated, output);
    } catch (error) {
      if (!existsSync(output)) throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
if (
  !readFileSync(path.join(sdk, 'src/components/native-specs', hostSpec)).equals(
    readFileSync(path.join(output, 'ReactNative', 'specs', hostSpec)),
  )
) {
  throw new Error(
    'The app codegen spec and its compiled Bloom host differ. Refresh the checked-in spec from the generated ReactNative/specs directory.',
  );
}
writeFileSync(path.join(build, 'artifact'), artifact);
