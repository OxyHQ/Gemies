import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { OxyCspExtensions } from '@oxy.so/core/server';
import { describe, expect, it } from 'vitest';
import * as serverCsp from '../../../server/src/csp';
import { GEMIES_SDK_CSP, withGemiesSdkCsp } from '../../src/csp';
import { VOICE_WORKLETS_REVISION, VOICE_WORKLETS_URL } from '../../src/lib/voice-worklets';

const PACKAGE = join(__dirname, '..', '..');
const SRC = join(PACKAGE, 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const declared = new Set(Object.values(GEMIES_SDK_CSP).flat());

describe('@gemies/sdk/csp', () => {
  it('declares exactly what the SDK loads in production', () => {
    expect(GEMIES_SDK_CSP).toEqual({
      connectSrc: ['https://api.gemies.ai', 'wss://api.gemies.ai', 'https://gemies.ai'],
      scriptSrc: ['https://gemies.ai', "'wasm-unsafe-eval'"],
      imgSrc: ['https://api.gemies.ai', 'blob:'],
      mediaSrc: ['https://api.gemies.ai'],
    });
  });

  it('declares every origin the SDK source names', () => {
    const named = sourceFiles(SRC).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\b(?:https?|wss?):\/\/[a-z0-9.-]+/gi)].map(
        ([origin]) => ({ file: relative(PACKAGE, file), origin }),
      ),
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter(({ origin }) => !declared.has(origin))).toEqual([]);
  });

  it('declares where the voice worklets come from', () => {
    const worklets = new URL(VOICE_WORKLETS_URL).origin;
    expect(GEMIES_SDK_CSP.scriptSrc).toContain(worklets);
  });

  it("adds the SDK's sources to the host's, keeping every host directive and source", () => {
    expect(
      withGemiesSdkCsp({ connectSrc: ['https://api.example.test'], frameSrc: ['https://x.test'] }),
    ).toEqual({
      connectSrc: [
        'https://api.example.test',
        'https://api.gemies.ai',
        'wss://api.gemies.ai',
        'https://gemies.ai',
      ],
      frameSrc: ['https://x.test'],
      scriptSrc: ['https://gemies.ai', "'wasm-unsafe-eval'"],
      imgSrc: ['https://api.gemies.ai', 'blob:'],
      mediaSrc: ['https://api.gemies.ai'],
    });
  });

  it('is what `@gemies/server/csp` gives a backend, which a host composes the same way', () => {
    expect(serverCsp.GEMIES_SDK_CSP).toEqual(GEMIES_SDK_CSP);
    const host = {
      connectSrc: ['https://api.example.test'],
      frameSrc: ['https://x.test'],
    } satisfies OxyCspExtensions;
    const composed: OxyCspExtensions = serverCsp.withGemiesSdkCsp(host);
    expect(composed).toEqual(withGemiesSdkCsp(host));
    expect(serverCsp.withGemiesSdkCsp()).toEqual(withGemiesSdkCsp());
  });

  it('is a leaf entry: nothing it imports reaches React or React Native', () => {
    for (const file of ['src/csp.ts', 'src/lib/origins.ts', 'src/lib/voice-protocol.ts']) {
      const imports = [
        ...readFileSync(join(PACKAGE, file), 'utf8').matchAll(/^import (?!type).*from '([^']+)'/gm),
      ].map(([, specifier]) => specifier);
      expect(imports.filter((specifier) => /react/.test(specifier ?? ''))).toEqual([]);
    }
  });
});

describe('voice worklets', () => {
  it("are named by their content's hash", () => {
    const bytes = readFileSync(join(PACKAGE, 'worklets', 'voice-processors.js'));
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    // Changed `worklets/voice-processors.js`? Set VOICE_WORKLETS_REVISION to this hash and run
    // `bun run --filter @alia/app stamp:voice-worklets` so the web app serves the new revision.
    expect(VOICE_WORKLETS_REVISION).toBe(hash);
  });
});
