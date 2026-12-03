import { DIFFS_VIEWER_GLOBAL, type DiffsViewer } from '../../../../../diffs-viewer/contract';
import { DIFFS_VIEWER_URL } from './diffs-assets';

let loading: Promise<DiffsViewer> | undefined;

function viewerOnPage(): DiffsViewer | undefined {
  return (globalThis as unknown as Record<string, DiffsViewer | undefined>)[DIFFS_VIEWER_GLOBAL];
}

/**
 * The diffs viewer, loaded the first time a patch asks for it, once for the page. A module script,
 * not an `import()`: the viewer is a bundle of its own (`diffs-viewer/entry.tsx`) that Metro never
 * sees. A load that fails is forgotten, so the next patch tries again.
 */
export function loadDiffsViewer(): Promise<DiffsViewer> {
  const loaded = viewerOnPage();
  if (loaded) return Promise.resolve(loaded);
  if (loading) return loading;
  const attempt = new Promise<DiffsViewer>((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.async = true;
    script.src = DIFFS_VIEWER_URL;
    script.onload = () => {
      const viewer = viewerOnPage();
      if (viewer) resolve(viewer);
      else reject(new Error('The diffs viewer loaded and did not register'));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`The diffs viewer could not be loaded from ${DIFFS_VIEWER_URL}`));
    };
    document.head.append(script);
  });
  loading = attempt;
  attempt.catch(() => {
    if (loading === attempt) loading = undefined;
  });
  return attempt;
}
