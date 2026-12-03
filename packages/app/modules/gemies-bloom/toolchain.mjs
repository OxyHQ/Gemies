// The published Bloom CLI does not yet bundle its Kotlin backend. Cache both tools from
// the same upstream revision, or use an explicit pair built from that checkout.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const REVISION = '1ecae504832ccdbeb748b62623df7169a315ec1a';
const RUST = '1.100.1';
const RUSTUP = '1.29.3';
const HOSTS = {
  'darwin-arm64': [
    'aarch64-apple-darwin',
    '63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    'bc107f1fb0228de7fa32413c89c1b305cea9cd256e94b01150cd054128145429',
  ],
  'linux-arm64': [
    'aarch64-unknown-linux-gnu',
    '9f608c142e0e38a78957d0661ba1dfaf0b6fb37184cfaa4b9a0aa57af6184282',
  ],
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    'b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55',
  ],
  'win32-x64': [
    'x86_64-pc-windows-msvc',
    '38027d51d69a5d05493627a0634dbea52d6cd793c8f072d2373d3f4163eec7db',
  ],
};

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`);
}

export async function toolchain(cache, revision = REVISION) {
  if (process.env.BLOOMC || process.env.BLOOM_NATIVE) {
    if (!existsSync(process.env.BLOOMC || '') || !existsSync(process.env.BLOOM_NATIVE || '')) {
      throw new Error(
        'Point both BLOOMC and BLOOM_NATIVE at the matching Bloom compiler binaries.',
      );
    }
    return { compiler: process.env.BLOOMC, backend: process.env.BLOOM_NATIVE };
  }

  const suffix = process.platform === 'win32' ? '.exe' : '';
  const install = path.join(cache, revision);
  const compiler = path.join(install, 'bin', 'bloomc' + suffix);
  const backend = path.join(install, 'bin', 'bloom-native' + suffix);
  if (existsSync(compiler) && existsSync(backend)) return { compiler, backend };

  const host = HOSTS[`${process.platform}-${process.arch}`];
  if (!host) throw new Error('Set BLOOMC and BLOOM_NATIVE for this build host.');
  mkdirSync(cache, { recursive: true });
  const scratch = mkdtempSync(path.join(cache, 'compile-'));
  try {
    const cargoHome = path.join(scratch, 'cargo');
    const cargoBin = path.join(cargoHome, 'bin');
    const env = {
      ...process.env,
      CARGO_HOME: cargoHome,
      CARGO_TARGET_DIR: path.join(scratch, 'target'),
      RUSTUP_HOME: path.join(scratch, 'rustup'),
      RUSTUP_TOOLCHAIN: RUST,
      PATH: cargoBin + path.delimiter + process.env.PATH,
    };
    const filename = 'rustup-init' + suffix;
    const url = `https://static.rust-lang.org/rustup/archive/${RUSTUP}/${host[0]}/${filename}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not download Rust for Bloom (${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== host[1]) {
      throw new Error('The Rust installer checksum did not match.');
    }
    const installer = path.join(scratch, filename);
    writeFileSync(installer, bytes, { mode: 0o700 });
    run(
      installer,
      ['-y', '--profile', 'minimal', '--no-modify-path', '--default-toolchain', RUST],
      { env },
    );
    const built = path.join(scratch, 'compiler');
    run(
      path.join(cargoBin, 'cargo' + suffix),
      [
        'install',
        '--locked',
        '--git',
        'https://github.com/OxyHQ/Bloom.git',
        '--rev',
        revision,
        '--root',
        built,
        'bloomc',
        'bloom_native',
      ],
      { env },
    );
    const ready = path.join(scratch, 'ready');
    mkdirSync(path.join(ready, 'bin'), { recursive: true });
    for (const name of ['bloomc', 'bloom-native']) {
      cpSync(path.join(built, 'bin', name + suffix), path.join(ready, 'bin', name + suffix));
    }
    try {
      renameSync(ready, install);
    } catch (error) {
      // Another Gradle build may have cached the same pair while this one compiled.
      if (!existsSync(compiler) || !existsSync(backend)) throw error;
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { compiler, backend };
}
