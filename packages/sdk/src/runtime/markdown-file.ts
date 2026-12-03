import { loadMarkdownFile } from '../lib/deferred/markdown-file';

/**
 * Hand a Markdown document to the person as a file: a download on web, the share sheet on a phone
 * (`lib/markdown-file.ts`). A conversation's export and a plan's download both go through here.
 */
export async function deliverMarkdownFile(
  filename: string,
  content: string,
  title: string,
): Promise<void> {
  const { deliverMarkdownFile: deliver } = await loadMarkdownFile();
  await deliver(filename, content, title);
}
