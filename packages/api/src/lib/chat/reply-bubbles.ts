import type { StreamTextTransform, TextStreamPart, ToolSet } from 'ai';
import { createToolMarkupGuard } from './tool-markup.js';

export const REPLY_BUBBLE_INSTRUCTIONS =
  'Occasionally divide a conversational answer into up to three short bubbles. ' +
  'Between two distinct thoughts, write [[next]] flush left on a line by itself. ' +
  'Use it only between nonempty parts of your answer. Keep Markdown blocks, lists, and code together.';

const MARKER = '[[next]]';
const PARAGRAPH_SEPARATOR = '\u2029';
const MAX_BREAKS = 2;

export function usesReplyBubbles(body: Record<string, unknown>): boolean {
  return body.stream === true && body.replyLayout === 'bubbles';
}

/** Every model stream that contributes to the same answer uses the same budget. */
type BubbleBudget = { breaks: number; hasText: boolean };

function markerPrefix(line: string): string | null {
  if (MARKER.startsWith(line)) return line;
  return line.trimEnd() === MARKER ? MARKER : null;
}

/** Recognizes code fences and literal backtick spans without changing their text. */
function markdownCode() {
  let fence: { token: string; listIndent: number } | undefined;
  let inlineTicks = 0;
  return {
    open: () => fence !== undefined || inlineTicks > 0,
    finishLine(line: string) {
      if (fence) {
        const delimiter = /^( *)(`{3,}|~{3,})(.*)$/.exec(line);
        if (
          delimiter &&
          delimiter[1].length <= fence.listIndent + 3 &&
          delimiter[2][0] === fence.token[0] &&
          delimiter[2].length >= fence.token.length &&
          delimiter[3].trim() === ''
        )
          fence = undefined;
        return;
      }
      // A fence may open on the same line as a Markdown list marker.
      const delimiter = /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?)(`{3,}|~{3,})(.*)$/.exec(line);
      if (!inlineTicks && delimiter && (delimiter[2][0] === '~' || !delimiter[3].includes('`'))) {
        fence = { token: delimiter[2], listIndent: delimiter[1].trim() ? delimiter[1].length : 0 };
        return;
      }
      if (line.trim() === '') inlineTicks = 0;
      if (!inlineTicks && /^(?: {4}|\t)/.test(line)) return;
      for (const match of line.matchAll(/`+/g)) {
        if (inlineTicks) {
          if (match[0].length === inlineTicks) inlineTicks = 0;
        } else {
          let index = match.index;
          while (line[index - 1] === '\\') index--;
          if ((match.index - index) % 2 === 0) inlineTicks = match[0].length;
        }
      }
    },
  };
}

export function createReplyBubbleNormalizer(budget: BubbleBudget = { breaks: 0, hasText: false }) {
  const code = markdownCode();
  let line = '';
  let ordinaryLine = false;
  let newline = '';
  let whiteSpace = '';
  let openBreak = false;
  let outgoing = '';

  const write = (text: string) => {
    if (/^\s*$/.test(text)) {
      whiteSpace += text;
      return;
    }
    const trailing = /\s*$/.exec(text)?.[0] ?? '';
    if (openBreak) {
      if (budget.hasText) {
        if (budget.breaks < MAX_BREAKS) {
          outgoing += PARAGRAPH_SEPARATOR;
          budget.breaks++;
        } else {
          outgoing += '\n\n';
        }
      }
      // Empty lines beside the marker are removed. Indentation on the next line still belongs to it.
      outgoing += whiteSpace.slice(
        Math.max(whiteSpace.lastIndexOf('\n'), whiteSpace.lastIndexOf('\r')) + 1,
      );
      openBreak = false;
    } else {
      outgoing += whiteSpace;
    }
    outgoing += text.slice(0, text.length - trailing.length);
    whiteSpace = trailing;
    budget.hasText = true;
  };

  const finishLine = (end: string, final = false) => {
    const marker = ordinaryLine ? null : markerPrefix(line);
    if (marker === MARKER || (final && marker)) {
      whiteSpace = '';
      openBreak = true;
    } else if (!marker?.startsWith('[[n')) {
      // A standalone incomplete protocol line contributes no visible text.
      if (!ordinaryLine) write(line);
      write(end);
      code.finishLine(line);
    }
    line = '';
    ordinaryLine = code.open();
  };

  const take = () => {
    const result = outgoing;
    outgoing = '';
    return result;
  };

  return {
    push(delta: string) {
      let text = newline + delta;
      // Do not interpret the first half of a split CRLF as a separate line end.
      newline = text.endsWith('\r') ? '\r' : '';
      if (newline) text = text.slice(0, -1);
      const fragments = text.split(/(\r\n|\n|\r)/);
      for (let i = 0; i < fragments.length; i += 2) {
        const fragment = fragments[i];
        line += fragment;
        if (ordinaryLine) write(fragment);
        else if (markerPrefix(line) === null) {
          // Most deltas are ordinary prose and flow before the model finishes the line.
          ordinaryLine = true;
          write(line);
        }
        if (fragments[i + 1]) finishLine(fragments[i + 1]);
      }
      return take();
    },
    finish() {
      finishLine(newline, true);
      if (!openBreak) outgoing += whiteSpace;
      return take();
    },
  };
}

function keepToolMarkup(budget: BubbleBudget) {
  const prose = createReplyBubbleNormalizer(budget);
  const markup = createToolMarkupGuard();
  let inToolMarkup = false;
  return {
    push(delta: string) {
      if (inToolMarkup) return delta;
      const content = prose.push(markup.push(delta));
      if (!markup.withheld) return content;
      // The route's existing tool-markup guard and fallback must receive the original arguments.
      inToolMarkup = true;
      return content + prose.finish() + markup.take();
    },
    finish() {
      return inToolMarkup ? '' : prose.push(markup.flush()) + prose.finish();
    },
  };
}

/** Converts reply markup before any SSE, room publishing, or transcript storage consumes text. */
export function replyBubbleTransform<Tools extends ToolSet = ToolSet>(
  options: { preserveToolMarkup?: boolean } = {},
): StreamTextTransform<Tools> {
  const budget: BubbleBudget = { breaks: 0, hasText: false };
  const normalizer = options.preserveToolMarkup ? keepToolMarkup : createReplyBubbleNormalizer;
  return () => {
    type Delta = Extract<TextStreamPart<ToolSet>, { type: 'text-delta' }>;
    let active: { delta: Delta; text: ReturnType<typeof normalizer> } | undefined;
    const finish = (controller: TransformStreamDefaultController<TextStreamPart<Tools>>) => {
      if (!active) return;
      const text = active.text.finish();
      if (text) controller.enqueue({ ...active.delta, text });
      active = undefined;
    };
    return new TransformStream({
      transform(part, controller) {
        if (part.type !== 'text-delta') {
          if (
            part.type === 'text-end' ||
            part.type === 'finish-step' ||
            part.type === 'finish' ||
            part.type === 'error' ||
            part.type === 'abort'
          )
            finish(controller);
          controller.enqueue(part);
          return;
        }
        if (active?.delta.id !== part.id) finish(controller);
        active ??= { delta: part, text: normalizer(budget) };
        active.delta = part;
        const text = active.text.push(part.text);
        if (text) controller.enqueue({ ...part, text });
      },
      flush: finish,
    });
  };
}

export function bubbleReplyOptions(system?: string, options?: { preserveToolMarkup?: boolean }) {
  return {
    system: system ? `${system}\n\n${REPLY_BUBBLE_INSTRUCTIONS}` : REPLY_BUBBLE_INSTRUCTIONS,
    experimental_transform: replyBubbleTransform(options),
  };
}
