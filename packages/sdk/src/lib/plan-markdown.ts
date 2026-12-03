import type { PlanStep } from '../types';

/** Continuation lines belong to the list item they follow, so they are indented under it. */
const indented = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n   ');

/** A plan as a Markdown document: its title, then the steps as a numbered list. */
export function planMarkdown(title: string, steps: readonly PlanStep[]): string {
  const items = steps.map((step, index) => {
    const action = `${index + 1}. ${indented(step.action)}`;
    const description = indented(step.description ?? '');
    return description ? `${action}\n   ${description}` : action;
  });
  return `# ${title}\n\n${items.join('\n')}\n`;
}
