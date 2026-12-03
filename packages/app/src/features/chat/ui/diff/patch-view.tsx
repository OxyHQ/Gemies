import { type DiffLinePoint, type GemiePatchViewProps, PatchLines } from '@gemies/sdk';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  MountedPatch,
  PatchViewEvents,
  PatchViewState,
} from '../../../../../diffs-viewer/contract';
import { DIFFS_WORKER_URL } from './diffs-assets';
import { loadDiffsViewer } from './load-diffs-viewer';

const pointKey = ({ side, line }: DiffLinePoint) => `${side}:${line}`;

const pointOf = (key: string): DiffLinePoint => {
  const [side, line] = key.split(':');
  return { side: side === 'old' ? 'old' : 'new', line: Number(line) };
};

/**
 * One file's patch, drawn by `@pierre/diffs` (`diffs-viewer/entry.tsx`) into an element of the page:
 * syntax highlighted by the shared worker pool, in the theme the person reads in, unified or split,
 * wrapped or scrolling.
 *
 * The viewer is loaded on demand, and until it has arrived the patch reads as the SDK's plain
 * lines, which the highlighted view then replaces in place: nothing waits behind a spinner. If it
 * never arrives (offline, a blocked script) the plain lines stay.
 *
 * The annotations are the app's own elements either way: under the highlighted view they are
 * portals into the elements the viewer makes under those lines, so they keep the app's theme and
 * words.
 */
export function PatchView({
  patch,
  layout,
  wrap,
  appearance,
  annotations,
  selection,
  onSelectLines,
}: GemiePatchViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef<MountedPatch | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [hosts, setHosts] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map());
  // Compared as words: the annotations are new elements far more often than they move.
  const annotatedKeys = annotations.map(({ at }) => pointKey(at)).join(' ');
  const annotated = useMemo(
    () => (annotatedKeys === '' ? [] : annotatedKeys.split(' ').map(pointOf)),
    [annotatedKeys],
  );
  const selectable = onSelectLines !== undefined;
  const state = useMemo<PatchViewState>(
    () => ({ patch, layout, wrap, appearance, annotated, selection, selectable }),
    [patch, layout, wrap, appearance, annotated, selection, selectable],
  );
  // The state the viewer mounts with is the latest at the time it arrives, not the first.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
    mounted.current?.update(state);
  }, [state]);

  const select = useRef(onSelectLines);
  useEffect(() => {
    select.current = onSelectLines;
  }, [onSelectLines]);
  const onAnnotationHost = useCallback<PatchViewEvents['onAnnotationHost']>((at, element) => {
    setHosts((current) => {
      const next = new Map(current);
      if (element === null) next.delete(pointKey(at));
      else next.set(pointKey(at), element);
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadDiffsViewer().then(
      (viewer) => {
        if (cancelled || host.current === null) return;
        mounted.current = viewer.mount(
          host.current,
          latest.current,
          { onSelectLines: (range) => select.current?.(range), onAnnotationHost },
          DIFFS_WORKER_URL,
        );
        setDrawn(true);
      },
      () => {},
    );
    return () => {
      cancelled = true;
      mounted.current?.unmount();
      mounted.current = null;
    };
  }, [onAnnotationHost]);

  return (
    <>
      {drawn ? null : (
        <PatchLines
          patch={patch}
          wrap={wrap}
          annotations={annotations}
          selection={selection}
          onSelectLines={onSelectLines}
        />
      )}
      <div ref={host} />
      {annotations.map(({ at, content }) => {
        const element = hosts.get(pointKey(at));
        return element ? createPortal(content, element, pointKey(at)) : null;
      })}
    </>
  );
}
