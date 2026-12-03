import type { GemieFileDiffRenderer } from '@gemies/sdk';
import { PatchView } from './patch-view';

/**
 * The web's drawing of a patch: syntax highlighted by a worker pool, unified or split. (Native has
 * `file-diff-renderer.native.tsx`, which brings none.)
 */
export const fileDiffRenderer: GemieFileDiffRenderer | undefined = {
  PatchView,
  layouts: ['unified', 'split'],
};
