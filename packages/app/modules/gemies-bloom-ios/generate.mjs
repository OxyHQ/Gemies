import { createHash } from 'node:crypto';
import {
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

const revision = 'ed536cc76e565b35840c1b011cdf29c8c566c49c';
const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(root, '../../../sdk/bloom');
const build = path.join(root, 'build');
const hash = createHash('sha256').update(revision);
const hostSpec = 'BloomIslandViewNativeComponent.ts';

function hashInput(relative) {
  hash
    .update(relative)
    .update('\0')
    .update(readFileSync(path.join(source, relative)));
}
hashInput('Package.bloom');
const files = readdirSync(path.join(source, 'Sources'), { recursive: true })
  .filter((name) => name.endsWith('.bloom'))
  .sort();
for (const name of files) hashInput(path.join('Sources', name));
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
    run(backend, [
      'emit',
      '--target',
      'swiftui',
      source,
      '--module',
      'ComposerSuggestions,ExchangePresentation',
      '--swift-package',
      stage,
    ]);
    try {
      renameSync(stage, output);
    } catch (error) {
      if (!existsSync(output)) throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
if (
  !readFileSync(path.resolve(source, '../src/components/native-specs', hostSpec)).equals(
    readFileSync(path.join(output, 'ReactNative', 'specs', hostSpec)),
  )
) {
  throw new Error(
    'The app codegen spec and its compiled Bloom host differ. Refresh the checked-in spec from the generated ReactNative/specs directory.',
  );
}
writeFileSync(path.join(build, 'artifact'), artifact);
