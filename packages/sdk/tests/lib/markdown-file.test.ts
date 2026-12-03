import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The one way a Markdown document reaches the person: a download on web, the share sheet else. */

const world = vi.hoisted(() => ({
  os: 'web',
  written: [] as [string, string][],
  shared: [] as object[],
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return world.os;
    },
  },
  Share: { share: async (content: object) => void world.shared.push(content) },
}));
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    uri: string;
    constructor(directory: string, name: string) {
      this.uri = `${directory}/${name}`;
    }
    async write(content: string) {
      world.written.push([this.uri, content]);
    }
  },
}));

import { deliverMarkdownFile } from '../../src/runtime/markdown-file';

beforeEach(() => {
  world.written = [];
  world.shared = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('deliverMarkdownFile', () => {
  it('downloads it on web under its name, and lets the URL go afterwards', async () => {
    world.os = 'web';
    vi.useFakeTimers();
    const anchor = { href: '', download: '', rel: '', click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('document', {
      createElement: () => anchor,
      body: { appendChild: vi.fn() },
    });
    const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:plan');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    await deliverMarkdownFile('plan.md', '# Plan', 'Plan');

    expect(anchor).toMatchObject({ href: 'blob:plan', download: 'plan.md' });
    expect(anchor.click).toHaveBeenCalledTimes(1);
    const blob = made.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe('text/markdown;charset=utf-8');
    expect(await blob.text()).toBe('# Plan');
    expect(revoked).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoked).toHaveBeenCalledWith('blob:plan');
  });

  it.each([
    ['ios', { url: 'file:///cache/plan.md', title: 'Plan' }],
    ['android', { message: '# Plan', title: 'Plan' }],
  ])('writes it to the cache and shares it on %s', async (os, shared) => {
    world.os = os;
    await deliverMarkdownFile('plan.md', '# Plan', 'Plan');
    expect(world.written).toEqual([['file:///cache/plan.md', '# Plan']]);
    expect(world.shared).toEqual([shared]);
  });
});
