import { type GemiePatchViewProps, PatchLines } from '@gemies/sdk';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MountedPatch, PatchViewState } from '../../../../../diffs-viewer/contract';
import { DIFFS_WORKER_URL } from './diffs-assets';
import { loadDiffsViewer } from './load-diffs-viewer';

/**
 * One file's patch, drawn by `@pierre/diffs` (`diffs-viewer/entry.tsx`) into an element of the page:
 * syntax highlighted by the shared worker pool, in the theme the person reads in, unified or split,
 * wrapped or scrolling.
 *
 * The viewer is loaded on demand, and until it has arrived the patch reads as the SDK's plain
 * lines, which the highlighted view then replaces in place: nothing waits behind a spinner. If it
 * never arrives (offline, a blocked script) the plain lines stay.
 */
export function PatchView({ patch, layout, wrap, appearance }: GemiePatchViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef<MountedPatch | null>(null);
  const [drawn, setDrawn] = useState(false);
  const state = useMemo<PatchViewState>(
    () => ({ patch, layout, wrap, appearance }),
    [patch, layout, wrap, appearance],
  );
  // The state the viewer mounts with is the latest at the time it arrives, not the first.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
    mounted.current?.update(state);
  }, [state]);

  useEffect(() => {
    let cancelled = false;
    loadDiffsViewer().then(
      (viewer) => {
        if (cancelled || host.current === null) return;
        mounted.current = viewer.mount(host.current, latest.current, DIFFS_WORKER_URL);
        setDrawn(true);
      },
      () => {},
    );
    return () => {
      cancelled = true;
      mounted.current?.unmount();
      mounted.current = null;
    };
  }, []);

  return (
    <>
      {drawn ? null : <PatchLines patch={patch} wrap={wrap} />}
      <div ref={host} />
    </>
  );
}
