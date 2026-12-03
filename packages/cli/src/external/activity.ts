/**
 * What a CLI is doing, as the conversation shows it (Gemies ADR 0043 §5): one line per tool it
 * uses, started and then finished. Read from each CLI's own event stream, best effort: a line this
 * reader does not know is skipped. What is sent is a title and a short target (a path, a command, a
 * pattern), and never a command's output. A finishing edit also carries the files it changed, with
 * what the CLI recorded of them (`diff`, `changes`), which Gemies turns into the diff the
 * conversation shows; nothing is read from disk or worked out here that the CLI did not record.
 */
import type { ActivityEvent, ActivityFileChange } from './types.js';

const MAX_SUMMARY = 160;
/**
 * The longest text Gemies reads of a report (`EXTERNAL_FILE_REPORT_MAX_CHARS`). A longer one is not
 * sent: one would also cost the report every other patch.
 */
const MAX_REPORT_TEXT = 1_000_000;
/** The most files one report names (`EXTERNAL_FILE_CHANGES_MAX`). */
const MAX_REPORT_FILES = 100;

/** What a finishing edit adds to its activity. */
type FileEdit = Pick<ActivityEvent, 'diff' | 'changes'>;

function short(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const one = value.replace(/\s+/g, ' ').trim();
  if (one === '') return undefined;
  return one.length > MAX_SUMMARY ? `${one.slice(0, MAX_SUMMARY - 1)}…` : one;
}

/** The part of a Claude Code tool's input that says what it acts on. */
export function claudeTarget(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') return undefined;
  const i = input as Record<string, unknown>;
  return (
    short(i.command) ??
    short(i.file_path) ??
    short(i.path) ??
    short(i.pattern) ??
    short(i.url) ??
    short(i.query) ??
    short(i.description) ??
    short(i.prompt)
  );
}

function reportText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= MAX_REPORT_TEXT ? value : undefined;
}

/**
 * One changed file with the texts recorded of it. An update with no patch is only drawn from both
 * texts: one alone would read as a file that did not change.
 */
function fileEdit(input: {
  path: string;
  operation: ActivityFileChange['operation'];
  diff?: string;
  before?: unknown;
  after?: unknown;
}): FileEdit {
  const { path, operation, diff } = input;
  let before = reportText(input.before);
  let after = reportText(input.after);
  if (
    operation === 'update' &&
    diff === undefined &&
    (before === undefined || after === undefined)
  ) {
    before = undefined;
    after = undefined;
  }
  return {
    ...(diff === undefined ? {} : { diff }),
    changes: [
      {
        path,
        operation,
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      },
    ],
  };
}

/** Claude Code's `structuredPatch` hunks as the bare `@@` hunks they stand for. */
function hunkText(structuredPatch: unknown): string | undefined {
  if (!Array.isArray(structuredPatch)) return undefined;
  const out: string[] = [];
  for (const hunk of structuredPatch) {
    if (hunk === null || typeof hunk !== 'object') return undefined;
    const { oldStart, oldLines, newStart, newLines, lines } = hunk as Record<string, unknown>;
    if (![oldStart, oldLines, newStart, newLines].every(Number.isInteger)) return undefined;
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) return undefined;
    out.push(`@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`, ...lines);
  }
  return out.length === 0 ? undefined : reportText(`${out.join('\n')}\n`);
}

/**
 * What Claude Code recorded of an edit, from the `tool_use_result` beside the tool's result. A call
 * that changed nothing records its error there as a string.
 */
function claudeEdit(tool: string, recorded: unknown): FileEdit {
  if (recorded === null || typeof recorded !== 'object') return {};
  const r = recorded as Record<string, unknown>;
  if (tool === 'NotebookEdit') {
    if (typeof r.notebook_path !== 'string' || r.error) return {};
    return fileEdit({
      path: r.notebook_path,
      operation: 'update',
      before: r.original_file,
      after: r.updated_file,
    });
  }
  if (tool !== 'Edit' && tool !== 'MultiEdit' && tool !== 'Write') return {};
  if (typeof r.filePath !== 'string') return {};
  const diff = hunkText(r.structuredPatch);
  return fileEdit({
    path: r.filePath,
    // Only `Write` says it created the file; an `Edit` that did looks like one of an empty file.
    operation: r.type === 'create' ? 'add' : 'update',
    ...(diff === undefined ? {} : { diff }),
    before: r.originalFile,
    // `Write` records the file's new text; `Edit` only the strings it swapped.
    after: tool === 'Write' ? r.content : undefined,
  });
}

/**
 * Activity from one Claude Code `stream-json` event. `assistant` messages carry `tool_use` blocks
 * (a tool starting); `user` messages carry the matching `tool_result` (it finished). `names` keeps
 * the tool of each call, so a result can say which one it closes.
 */
export function claudeActivity(event: unknown, names: Map<string, ActivityEvent>): ActivityEvent[] {
  if (event === null || typeof event !== 'object') return [];
  const e = event as {
    type?: unknown;
    message?: { content?: unknown };
    tool_use_result?: unknown;
  };
  if (e.type !== 'assistant' && e.type !== 'user') return [];
  const content = e.message?.content;
  if (!Array.isArray(content)) return [];
  // The record sits beside the message, not inside a block: with two results it names neither.
  const results = content.filter((block) => (block as { type?: unknown })?.type === 'tool_result');
  const recorded = results.length === 1 ? e.tool_use_result : undefined;
  const out: ActivityEvent[] = [];
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue;
    const b = block as Record<string, unknown>;
    if (e.type === 'assistant' && b.type === 'tool_use' && typeof b.id === 'string') {
      const started: ActivityEvent = {
        id: b.id,
        tool: typeof b.name === 'string' ? b.name : 'tool',
        ...(claudeTarget(b.input) ? { summary: claudeTarget(b.input) as string } : {}),
        status: 'running',
      };
      names.set(b.id, started);
      out.push(started);
    } else if (e.type === 'user' && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
      const started = names.get(b.tool_use_id);
      if (!started) continue;
      names.delete(b.tool_use_id);
      out.push({
        ...started,
        status: b.is_error === true ? 'error' : 'done',
        ...claudeEdit(started.tool, recorded),
      });
    }
  }
  return out;
}

/** `/bin/bash -lc 'cat a.txt'` is Codex wrapping a command in a shell; the person wrote `cat a.txt`. */
function unwrapShell(command: string): string {
  const match = /^(?:\/\S+\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim());
  return match ? match[2] : command;
}

/**
 * The files a Codex `file_change` item names. `codex exec --json` records each one's path and kind
 * and nothing else: no patch, no contents, and not where a moved file went.
 */
function codexChanges(changes: readonly unknown[]): ActivityFileChange[] {
  const out: ActivityFileChange[] = [];
  for (const change of changes.slice(0, MAX_REPORT_FILES)) {
    if (change === null || typeof change !== 'object') continue;
    const { path, kind } = change as { path?: unknown; kind?: unknown };
    if (typeof path !== 'string') continue;
    if (kind !== 'add' && kind !== 'update' && kind !== 'delete') continue;
    out.push({ path, operation: kind });
  }
  return out;
}

/**
 * Activity from one Codex `exec --json` event: `item.started` and `item.completed` for the items
 * that are work (a command, a file change, a tool call, a web search), not for its messages.
 */
export function codexActivity(event: unknown): ActivityEvent[] {
  if (event === null || typeof event !== 'object') return [];
  const e = event as { type?: unknown; item?: unknown };
  if ((e.type !== 'item.started' && e.type !== 'item.completed') || e.item === null) return [];
  if (typeof e.item !== 'object') return [];
  const item = e.item as Record<string, unknown>;
  if (typeof item.id !== 'string') return [];
  const running = e.type === 'item.started';

  let tool: string | undefined;
  let summary: string | undefined;
  let failed = false;
  let edited: ActivityFileChange[] = [];
  switch (item.type) {
    case 'command_execution':
      tool = 'Shell';
      summary = short(typeof item.command === 'string' ? unwrapShell(item.command) : undefined);
      failed = typeof item.exit_code === 'number' && item.exit_code !== 0;
      break;
    case 'file_change': {
      tool = 'Edit';
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes
        .map((c) => (c && typeof c === 'object' ? (c as { path?: unknown }).path : undefined))
        .filter((p): p is string => typeof p === 'string');
      summary = short(
        paths.slice(0, 3).join(', ') + (paths.length > 3 ? ` +${paths.length - 3}` : ''),
      );
      failed = item.status === 'failed';
      // A failed (or declined) change lists what was proposed, not what happened to any file.
      if (!running && !failed) edited = codexChanges(changes);
      break;
    }
    case 'mcp_tool_call':
      tool =
        [item.server, item.tool].filter((x): x is string => typeof x === 'string').join(' · ') ||
        'Tool';
      failed = item.status === 'failed';
      break;
    case 'web_search':
      tool = 'Web search';
      summary = short(item.query);
      break;
    default:
      return [];
  }
  return [
    {
      id: item.id,
      tool,
      ...(summary ? { summary } : {}),
      status: running ? 'running' : failed ? 'error' : 'done',
      ...(edited.length > 0 ? { changes: edited } : {}),
    },
  ];
}
