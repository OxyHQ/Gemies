/**
 * The Markdown file writer on web, imported statically: an `import()` here would be an async chunk
 * boundary inside the SDK (see `./image-data-url.web.ts`). Native keeps the lazy load.
 */

import * as MarkdownFile from '../markdown-file';

export const loadMarkdownFile = async () => MarkdownFile;
