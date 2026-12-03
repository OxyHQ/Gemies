import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const cli = join(root, 'packages', 'cli');

describe('third-party notices', () => {
  it('ship with the client, as the repository states them', () => {
    const shipped = readFileSync(join(cli, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    expect(shipped).toBe(readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8'));
    expect(shipped).toContain('MIT License');
    expect(shipped).toMatch(/Copyright \(c\) 2026 .+/);
    expect(shipped).toContain('Permission is hereby granted, free of charge');
    const manifest = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')) as {
      files: string[];
    };
    expect(manifest.files).toContain('THIRD_PARTY_NOTICES.md');
  });
});
