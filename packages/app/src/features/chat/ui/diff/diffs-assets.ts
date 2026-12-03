/**
 * Where the web app serves what draws a code change (`scripts/build-diffs-viewer.mjs`): the viewer
 * built from `@pierre/diffs` and the library's highlighting worker, both under the library's
 * version. The version in the path follows the dependency (`diffs-assets.test.ts` holds the two
 * together), so a deploy of a newer library never serves an older page a worker it does not speak.
 */
export const DIFFS_VERSION = '1.7.2';

/** Same-origin, as a worker must be. */
export const DIFFS_VIEWER_URL = `/diffs/${DIFFS_VERSION}/viewer.js`;
export const DIFFS_WORKER_URL = `/diffs/${DIFFS_VERSION}/worker.js`;
