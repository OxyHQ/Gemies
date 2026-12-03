import type { GemieFileDiffRenderer } from '@gemies/sdk';

/**
 * How native draws the patch of a file an agent changed: with the SDK's own monospace lines,
 * collapsible per file like the web's. The web's renderer (`file-diff-renderer.tsx`, on
 * `@pierre/diffs`, which needs the DOM and web workers) is never bundled here: Metro takes this
 * file on native, and both are `.tsx` so that it does, whatever order it tries extensions in.
 */
export const fileDiffRenderer: GemieFileDiffRenderer | undefined = undefined;
