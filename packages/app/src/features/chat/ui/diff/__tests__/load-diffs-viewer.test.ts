import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The diffs viewer is a module script the page adds the first time a patch is drawn. The rules under
 * test: it is added once however many patches ask, and answered from the page once it has
 * registered; a script that fails, or loads and registers nothing, rejects, and is forgotten so the
 * next patch tries again.
 */

interface FakeScript {
  type?: string;
  src?: string;
  async?: boolean;
  onload?: () => void;
  onerror?: () => void;
  remove: () => void;
}

const scripts: FakeScript[] = [];
const appended = vi.fn();

beforeEach(() => {
  scripts.length = 0;
  appended.mockClear();
  vi.resetModules();
  vi.stubGlobal('document', {
    createElement: () => {
      const script: FakeScript = { remove: vi.fn() };
      scripts.push(script);
      return script;
    },
    head: { append: appended },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, '__gemiesDiffsViewer');
});

const load = async () => (await import('../load-diffs-viewer')).loadDiffsViewer;

describe('loadDiffsViewer', () => {
  it('adds the viewer as a module script from the page’s own origin, once for any number of askers', async () => {
    const loadDiffsViewer = await load();
    const first = loadDiffsViewer();
    const second = loadDiffsViewer();
    expect(second).toBe(first);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({
      type: 'module',
      async: true,
      src: '/diffs/1.7.2/viewer.js',
    });
    expect(appended).toHaveBeenCalledWith(scripts[0]);

    const viewer = { mount: vi.fn() };
    Object.assign(globalThis, { __gemiesDiffsViewer: viewer });
    scripts[0]?.onload?.();
    await expect(first).resolves.toBe(viewer);
  });

  it('answers from the page, with no script, once the viewer is there', async () => {
    const viewer = { mount: vi.fn() };
    Object.assign(globalThis, { __gemiesDiffsViewer: viewer });
    const loadDiffsViewer = await load();
    await expect(loadDiffsViewer()).resolves.toBe(viewer);
    expect(scripts).toHaveLength(0);
  });

  it('rejects when the script cannot be loaded, takes it away, and tries again next time', async () => {
    const loadDiffsViewer = await load();
    const failed = loadDiffsViewer();
    scripts[0]?.onerror?.();
    await expect(failed).rejects.toThrow(/could not be loaded from \/diffs\/1\.7\.2\/viewer\.js/);
    expect(scripts[0]?.remove).toHaveBeenCalled();

    const again = loadDiffsViewer();
    expect(scripts).toHaveLength(2);
    const viewer = { mount: vi.fn() };
    Object.assign(globalThis, { __gemiesDiffsViewer: viewer });
    scripts[1]?.onload?.();
    await expect(again).resolves.toBe(viewer);
  });

  it('rejects when the script loads and registers nothing', async () => {
    const loadDiffsViewer = await load();
    const silent = loadDiffsViewer();
    scripts[0]?.onload?.();
    await expect(silent).rejects.toThrow(/did not register/);
  });
});
