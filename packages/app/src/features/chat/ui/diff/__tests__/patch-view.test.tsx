import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The web's drawing of a patch. The rules under test: a patch reads as the SDK's plain lines until
 * the viewer has loaded, and the viewer then draws it in place with what the person chose (layout,
 * wrapping, theme), the latest of it even when it changed while the viewer loaded; a change of those
 * choices reaches the viewer without drawing it afresh; leaving takes the patch away; and a viewer
 * that never arrives leaves the plain lines.
 */

const world = vi.hoisted(() => ({
  load: vi.fn(),
  mounted: [] as Array<{ container: unknown; state: unknown; workerUrl: string }>,
  update: vi.fn(),
  unmount: vi.fn(),
}));

vi.mock('@gemies/sdk', async () => {
  const ReactModule = await import('react');
  return {
    PatchLines: (props: { patch: string; wrap: boolean }) =>
      ReactModule.createElement('PatchLines', props),
  };
});
vi.mock('../load-diffs-viewer', () => ({ loadDiffsViewer: world.load }));

import { fileDiffRenderer } from '../file-diff-renderer';
import { PatchView } from '../patch-view';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const container = { id: 'host' };
const viewer = {
  mount: (host: unknown, state: unknown, workerUrl: string) => {
    world.mounted.push({ container: host, state, workerUrl });
    return { update: world.update, unmount: world.unmount };
  },
};

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  world.mounted.length = 0;
  world.update.mockClear();
  world.unmount.mockClear();
  world.load.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

const PATCH = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n';
const props = {
  patch: PATCH,
  path: 'a.ts',
  layout: 'unified',
  wrap: false,
  appearance: 'light',
} as const;

function show(element: React.ReactElement) {
  act(() => {
    renderer = create(element, { createNodeMock: () => container });
  });
  return (renderer as unknown as ReactTestRenderer).root;
}

describe('the web patch view', () => {
  it('reads as plain lines until the viewer has loaded, then the viewer draws in the page’s element', async () => {
    let arrive: (v: typeof viewer) => void = () => {};
    world.load.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    const root = show(<PatchView {...props} layout="split" wrap appearance="dark" />);
    expect(root.findByType('PatchLines' as never).props).toEqual({ patch: PATCH, wrap: true });
    expect(world.mounted).toHaveLength(0);

    await act(async () => arrive(viewer));
    expect(world.mounted).toEqual([
      {
        container,
        state: { patch: PATCH, layout: 'split', wrap: true, appearance: 'dark' },
        workerUrl: '/diffs/1.7.2/worker.js',
      },
    ]);
    expect(root.findAllByType('PatchLines' as never)).toHaveLength(0);
  });

  it('mounts with what the person chose last, even if they changed it while the viewer loaded', async () => {
    let arrive: (v: typeof viewer) => void = () => {};
    world.load.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    show(<PatchView {...props} />);
    act(() => {
      (renderer as unknown as ReactTestRenderer).update(
        <PatchView {...props} wrap layout="split" />,
      );
    });
    await act(async () => arrive(viewer));
    expect(world.mounted[0]?.state).toMatchObject({ layout: 'split', wrap: true });
  });

  it('hands a change of choices to the viewer that is drawing, without mounting it again', async () => {
    world.load.mockResolvedValue(viewer);
    show(<PatchView {...props} />);
    await act(async () => {});
    expect(world.mounted).toHaveLength(1);
    act(() => {
      (renderer as unknown as ReactTestRenderer).update(<PatchView {...props} appearance="dark" />);
    });
    expect(world.update).toHaveBeenLastCalledWith({
      patch: PATCH,
      layout: 'unified',
      wrap: false,
      appearance: 'dark',
    });
    expect(world.mounted).toHaveLength(1);
  });

  it('takes the patch away when it leaves the screen', async () => {
    world.load.mockResolvedValue(viewer);
    show(<PatchView {...props} />);
    await act(async () => {});
    act(() => renderer?.unmount());
    renderer = null;
    expect(world.unmount).toHaveBeenCalledTimes(1);
  });

  it('draws nothing if it left before the viewer arrived', async () => {
    let arrive: (v: typeof viewer) => void = () => {};
    world.load.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    show(<PatchView {...props} />);
    act(() => renderer?.unmount());
    renderer = null;
    await act(async () => arrive(viewer));
    expect(world.mounted).toHaveLength(0);
  });

  it('keeps the plain lines if the viewer never arrives', async () => {
    world.load.mockRejectedValue(new Error('offline'));
    const root = show(<PatchView {...props} />);
    await act(async () => {});
    expect(root.findAllByType('PatchLines' as never)).toHaveLength(1);
    expect(world.mounted).toHaveLength(0);
  });
});

describe('the web renderer', () => {
  it('can draw both layouts, so the viewer offers the choice', () => {
    expect(fileDiffRenderer?.layouts).toEqual(['unified', 'split']);
    expect(fileDiffRenderer?.PatchView).toBe(PatchView);
  });
});
