/**
 * The Markdown file writer, loaded when a document is first handed over: on native nothing before
 * that evaluates `expo-file-system` for it.
 */
export const loadMarkdownFile = () => import('../markdown-file');
