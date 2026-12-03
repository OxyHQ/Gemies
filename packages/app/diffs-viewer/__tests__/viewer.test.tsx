import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffsViewer, PatchViewEvents, PatchViewState } from '../contract';
import {
  DIFF_THEMES,
  fromLibraryRange,
  patchDiffOptions,
  patchSelectionOptions,
  toLibraryRange,
} from '../patch-options';

/**
 * The diffs viewer, the bundle the page loads on demand. The rules under test: a patch is drawn
 * with the choices the person made, in the theme they read in, with no header of the library's own;
 * the viewer registers itself where the page looks; every patch is drawn in a root of its own, with
 * the shared worker pool, and a change of choices draws it again in the same root; leaving takes the
 * patch away and gives the pool back, which stops its workers a while after the last patch goes.
 * Where lines can be picked, the library's selection answers in the page's words; an annotated line
 * gets an element the page is told about; the picked lines are marked.
 */

const world = vi.hoisted(() => ({
  roots: [] as Array<{ render: ReturnType<typeof vi.fn>; unmount: ReturnType<typeof vi.fn> }>,
  pools: [] as Array<{
    options: unknown;
    highlighter: unknown;
    terminate: ReturnType<typeof vi.fn>;
    initialize: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('react-dom/client', () => ({
  createRoot: () => {
    const root = { render: vi.fn(), unmount: vi.fn() };
    world.roots.push(root);
    return root;
  },
}));
vi.mock('@pierre/diffs/react', async () => {
  const ReactModule = await import('react');
  return {
    WorkerPoolContext: ReactModule.createContext(undefined),
    PatchDiff: () => null,
  };
});
vi.mock('@pierre/diffs/worker', () => ({
  WorkerPoolManager: class {
    terminate = vi.fn();
    initialize = vi.fn(async () => {});
    constructor(
      public options: unknown,
      public highlighter: unknown,
    ) {
      world.pools.push(this as never);
    }
  },
}));

const state: PatchViewState = {
  patch: 'diff --git a/a b/a\n',
  layout: 'unified',
  wrap: false,
  appearance: 'light',
  annotated: [],
  selection: null,
  selectable: false,
};

const events: PatchViewEvents = { onSelectLines: vi.fn(), onAnnotationHost: vi.fn() };

describe('patchDiffOptions', () => {
  it.each([
    [
      'unified, scrolling, light',
      {},
      { diffStyle: 'unified', overflow: 'scroll', themeType: 'light' },
    ],
    [
      'split',
      { layout: 'split' as const },
      { diffStyle: 'split', overflow: 'scroll', themeType: 'light' },
    ],
    ['wrapped', { wrap: true }, { diffStyle: 'unified', overflow: 'wrap', themeType: 'light' }],
    [
      'dark',
      { appearance: 'dark' as const },
      { diffStyle: 'unified', overflow: 'scroll', themeType: 'dark' },
    ],
  ])('draws %s, with no header of the library’s own', (_name, change, expected) => {
    expect(patchDiffOptions({ ...state, ...change })).toEqual({
      theme: DIFF_THEMES,
      disableFileHeader: true,
      ...expected,
    });
  });

  it('loads both themes, named as the library names them', () => {
    expect(DIFF_THEMES).toEqual({ light: 'pierre-light', dark: 'pierre-dark' });
  });
});

describe('picking lines', () => {
  const range = { from: { side: 'old', line: 2 }, to: { side: 'new', line: 4 } } as const;
  const library = { start: 2, side: 'deletions', end: 4, endSide: 'additions' } as const;

  it('names the sides of a range as the library does, and back', () => {
    expect(toLibraryRange(range)).toEqual(library);
    expect(fromLibraryRange(library)).toEqual(range);
    // A range within one side names it once.
    expect(fromLibraryRange({ start: 1, side: 'deletions', end: 3 })).toEqual({
      from: { side: 'old', line: 1 },
      to: { side: 'old', line: 3 },
    });
  });

  it('is on only where lines can be picked, and answers from the numbers and the gutter button', () => {
    expect(patchSelectionOptions(false, vi.fn())).toEqual({});
    const picked = vi.fn();
    const options = patchSelectionOptions(true, picked);
    expect(options).toMatchObject({ enableLineSelection: true, enableGutterUtility: true });
    options.onLineSelectionEnd?.(library);
    options.onGutterUtilityClick?.(library);
    expect(picked.mock.calls).toEqual([[range], [range]]);
    // A selection taken back picks nothing.
    options.onLineSelectionEnd?.(null);
    expect(picked).toHaveBeenCalledTimes(2);
  });
});

describe('the viewer', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    world.roots.length = 0;
    world.pools.length = 0;
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    vi.stubGlobal('Worker', class {});
    await import('../entry');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, '__gemiesDiffsViewer');
  });

  const viewer = () => (globalThis as unknown as Record<string, DiffsViewer>).__gemiesDiffsViewer;

  it('registers itself where the page looks', () => {
    expect(typeof viewer()?.mount).toBe('function');
  });

  it('draws a patch in a root of its own, and again in it when the choices change', () => {
    const mounted = viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    expect(world.roots).toHaveLength(1);
    expect(world.roots[0]?.render).toHaveBeenCalledTimes(1);
    mounted?.update({ ...state, layout: 'split' });
    expect(world.roots).toHaveLength(1);
    expect(world.roots[0]?.render).toHaveBeenCalledTimes(2);
  });

  it('makes an element under each annotated line, and marks the picked ones', () => {
    const annotated = [{ side: 'old', line: 3 }] as const;
    viewer()?.mount(
      {} as HTMLElement,
      {
        ...state,
        annotated,
        selection: { from: annotated[0], to: annotated[0] },
        selectable: true,
      },
      events,
      '/diffs/x/worker.js',
    );
    const drawn = world.roots[0]?.render.mock.calls[0]?.[0] as {
      props: { children: { props: Record<string, never> } };
    };
    const diff = drawn.props.children.props as unknown as {
      options: Record<string, unknown>;
      selectedLines: unknown;
      lineAnnotations: Array<{ side: string; lineNumber: number; metadata: unknown }>;
      renderAnnotation: (a: unknown) => { key: string; props: Record<string, unknown> };
    };
    expect(diff.options.enableLineSelection).toBe(true);
    expect(diff.selectedLines).toEqual({
      start: 3,
      side: 'deletions',
      end: 3,
      endSide: 'deletions',
    });
    expect(diff.lineAnnotations).toEqual([
      { side: 'deletions', lineNumber: 3, metadata: annotated[0] },
    ]);
    const host = diff.renderAnnotation(diff.lineAnnotations[0]);
    expect(host.key).toBe('old:3');
    expect(host.props).toEqual({ side: 'old', line: 3, onHost: events.onAnnotationHost });
  });

  it('shares one pool between patches, made from the worker it was told, with both themes', () => {
    viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    expect(world.pools).toHaveLength(1);
    const pool = world.pools[0] as (typeof world.pools)[number];
    const options = pool.options as { workerFactory: () => unknown; poolSize: number };
    expect(pool.highlighter).toEqual({ theme: DIFF_THEMES, tokenizeMaxLineLength: 1_000 });
    expect(options.workerFactory()).toBeInstanceOf(Worker);
    expect(options.poolSize).toBe(4);
  });

  it('takes the patch away and stops the pool a while after the last one goes', () => {
    const one = viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    const two = viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    one?.unmount();
    expect(world.roots[0]?.unmount).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(world.pools[0]?.terminate).not.toHaveBeenCalled();
    two?.unmount();
    // Taking it away twice gives nothing back twice.
    two?.unmount();
    vi.advanceTimersByTime(29_000);
    expect(world.pools[0]?.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(world.pools[0]?.terminate).toHaveBeenCalledTimes(1);
  });

  it('keeps the pool for a patch that comes back before it is stopped, and makes a new one after', () => {
    viewer()
      ?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js')
      .unmount();
    vi.advanceTimersByTime(10_000);
    viewer()
      ?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js')
      .unmount();
    vi.advanceTimersByTime(29_000);
    expect(world.pools).toHaveLength(1);
    expect(world.pools[0]?.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(world.pools[0]?.terminate).toHaveBeenCalledTimes(1);
    viewer()?.mount({} as HTMLElement, state, events, '/diffs/x/worker.js');
    expect(world.pools).toHaveLength(2);
  });
});
