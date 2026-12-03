/**
 * Reading and writing unified patches, whichever way a CLI wrote them down (ADR 0043 §5).
 *
 * The coding CLIs record an edit in different shapes: a full `diff --git` patch, `---`/`+++` with no
 * `diff --git`, bare `@@` hunks (Codex), one patch for several files with an `Index:` line before
 * each (OpenCode). This reads any of them into sections — one per file — and writes a section back
 * as the one form the clients draw: `diff --git` headers, then the hunks. The parser follows each
 * hunk by its line counts, so a deleted line that reads `-- x` or an added `++ y` is a line of the
 * hunk and never a file header.
 */

/** One file of a patch, as the patch described it. */
export interface PatchSection {
  /** The old name; `null` is `/dev/null` (a new file); `undefined` when the patch named none. */
  oldPath?: string | null;
  newPath?: string | null;
  newFile: boolean;
  deletedFile: boolean;
  /** The file mode of a new or deleted file (`100644`), when the patch said it. */
  mode?: string;
  renamed: boolean;
  similarity?: number;
  binary: boolean;
  /** Each hunk: its `@@` line, then its lines (` `, `-`, `+`, `\ No newline at end of file`). */
  hunks: string[][];
  additions: number;
  deletions: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const GIT_HEADER = /^diff --git (.+)$/;
/** `/dev/null`, or a name with the trailing `\t<timestamp>` a `---`/`+++` line may carry. */
const NULL_PATH = '/dev/null';

/** Strips the quotes a name carries when it has spaces or escapes (`"a/my file.ts"`). */
function unquote(name: string): string {
  if (!name.startsWith('"') || !name.endsWith('"') || name.length < 2) return name;
  try {
    const parsed: unknown = JSON.parse(name);
    return typeof parsed === 'string' ? parsed : name;
  } catch {
    return name.slice(1, -1);
  }
}

/** The name on a `---` or `+++` line: no timestamp, no quotes; `null` for `/dev/null`. */
function headerName(raw: string): string | null {
  const withoutStamp = raw.startsWith('"') ? raw : (raw.split('\t')[0] ?? raw);
  const name = unquote(withoutStamp.trim());
  return name === NULL_PATH ? null : name;
}

/** The two names of a `diff --git a/x b/y` line, quoted or not, with their `a/` and `b/` removed. */
function gitHeaderNames(rest: string): { oldPath: string; newPath: string } | null {
  const quoted = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|.+)$/.exec(rest);
  // `a/x b/x`, the common case, even when the name holds a space.
  const same = /^a\/(.+) b\/\1$/.exec(rest);
  if (same?.[1] !== undefined) return { oldPath: same[1], newPath: same[1] };
  if (!quoted?.[1] || !quoted[2]) return null;
  const strip = (name: string, prefix: 'a/' | 'b/') => {
    const bare = unquote(name);
    return bare.startsWith(prefix) ? bare.slice(prefix.length) : bare;
  };
  return { oldPath: strip(quoted[1], 'a/'), newPath: strip(quoted[2], 'b/') };
}

function emptySection(): PatchSection {
  return {
    newFile: false,
    deletedFile: false,
    renamed: false,
    binary: false,
    hunks: [],
    additions: 0,
    deletions: 0,
  };
}

/** Whether `---` at `index` opens a file header: a `+++` line follows it. */
function opensFileHeader(lines: readonly string[], index: number): boolean {
  return lines[index]?.startsWith('--- ') === true && lines[index + 1]?.startsWith('+++ ') === true;
}

/**
 * Splits a patch into one section per file. Text that is no patch at all (a file's raw contents)
 * gives no sections.
 */
export function parsePatchSections(text: string): PatchSection[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();

  const sections: PatchSection[] = [];
  // One object, not loose `let`s a closure assigns: TypeScript would narrow those to `null`.
  const state = {
    section: null as PatchSection | null,
    /** The patch opened this file with `diff --git`, so its names carry `a/` and `b/`. */
    git: false,
    /** `section` has had its `---` and `+++` lines already. */
    named: false,
    hunk: null as string[] | null,
    oldLeft: 0,
    newLeft: 0,
  };

  const open = (git: boolean): PatchSection => {
    const next = emptySection();
    sections.push(next);
    Object.assign(state, { section: next, git, named: false, hunk: null });
    return next;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const { hunk } = state;

    if (hunk !== null) {
      if (line.startsWith('\\')) {
        hunk.push(line);
        continue;
      }
      if (state.oldLeft > 0 || state.newLeft > 0) {
        const mark = line.charAt(0);
        // A blank line is context whose single space an editor stripped.
        if (mark === ' ' || line === '') {
          hunk.push(line === '' ? ' ' : line);
          state.oldLeft--;
          state.newLeft--;
          continue;
        }
        if (mark === '-' && state.oldLeft > 0) {
          hunk.push(line);
          state.oldLeft--;
          if (state.section) state.section.deletions++;
          continue;
        }
        if (mark === '+' && state.newLeft > 0) {
          hunk.push(line);
          state.newLeft--;
          if (state.section) state.section.additions++;
          continue;
        }
        // Fewer lines than the header promised: the hunk was cut, and this line is not its own.
      }
      state.hunk = null;
    }

    const gitHeader = GIT_HEADER.exec(line);
    if (gitHeader?.[1] !== undefined) {
      const next = open(true);
      const names = gitHeaderNames(gitHeader[1]);
      if (names) {
        next.oldPath = names.oldPath;
        next.newPath = names.newPath;
      }
      continue;
    }

    if (line.startsWith('Index: ')) {
      const next = open(false);
      const name = unquote(line.slice('Index: '.length).trim());
      next.oldPath = name;
      next.newPath = name;
      continue;
    }

    if (opensFileHeader(lines, i)) {
      // The header lines of a section `diff --git` or `Index:` opened name that same file.
      const reuse = state.section !== null && !state.named && state.section.hunks.length === 0;
      const target = reuse && state.section !== null ? state.section : open(false);
      const oldName = headerName((lines[i] ?? '').slice(4));
      const newName = headerName((lines[i + 1] ?? '').slice(4));
      // `diff -u a/x b/x` names its files with the prefixes git adds; a plain patch does not.
      const prefixed =
        state.git ||
        ((oldName === null || oldName.startsWith('a/')) &&
          (newName === null || newName.startsWith('b/')) &&
          !(oldName === null && newName === null));
      const without = (name: string | null, prefix: string) =>
        prefixed && name?.startsWith(prefix) === true ? name.slice(prefix.length) : name;
      target.oldPath = without(oldName, 'a/');
      target.newPath = without(newName, 'b/');
      if (target.oldPath === null) target.newFile = true;
      if (target.newPath === null) target.deletedFile = true;
      state.named = true;
      i++;
      continue;
    }

    const header = HUNK_HEADER.exec(line);
    if (header) {
      // Bare hunks, as Codex writes them, belong to a file the patch does not name.
      const target = state.section ?? open(false);
      const next = [line];
      target.hunks.push(next);
      state.hunk = next;
      state.oldLeft = header[2] === undefined ? 1 : Number(header[2]);
      state.newLeft = header[4] === undefined ? 1 : Number(header[4]);
      continue;
    }

    const current = state.section;
    if (current === null) continue;
    if (line.startsWith('new file mode ')) {
      current.newFile = true;
      current.mode = line.slice('new file mode '.length).trim();
    } else if (line.startsWith('deleted file mode ')) {
      current.deletedFile = true;
      current.mode = line.slice('deleted file mode '.length).trim();
    } else if (line.startsWith('rename from ')) {
      current.renamed = true;
      current.oldPath = unquote(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      current.renamed = true;
      current.newPath = unquote(line.slice('rename to '.length));
    } else if (line.startsWith('similarity index ')) {
      const percent = Number.parseInt(line.slice('similarity index '.length), 10);
      if (Number.isFinite(percent)) current.similarity = percent;
    } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      current.binary = true;
    }
  }
  return sections;
}

/** A name as `diff --git` writes it: quoted only when a space or an escape would break it. */
function quoteName(name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character is what is escaped
  return /[\s"\\\u0000-\u001f]/.test(name) ? JSON.stringify(name) : name;
}

export interface GitPatchInput {
  oldPath: string | null;
  newPath: string | null;
  mode?: string;
  renamed?: boolean;
  similarity?: number;
  binary?: boolean;
  hunks: readonly (readonly string[])[];
}

/**
 * One file as a `diff --git` section: the headers a reader or parser expects, then the hunks. A file
 * with no hunks (empty, renamed unchanged, binary) keeps its headers and says what happened.
 */
export function formatGitPatch(input: GitPatchInput): string {
  const { oldPath, newPath } = input;
  const head = oldPath ?? newPath ?? '';
  const tail = newPath ?? oldPath ?? '';
  const out = [`diff --git ${quoteName(`a/${head}`)} ${quoteName(`b/${tail}`)}`];
  const mode = input.mode ?? '100644';
  if (oldPath === null) out.push(`new file mode ${mode}`);
  else if (newPath === null) out.push(`deleted file mode ${mode}`);
  if (input.renamed && oldPath !== null && newPath !== null && oldPath !== newPath) {
    out.push(`similarity index ${input.similarity ?? 100}%`);
    out.push(`rename from ${quoteName(oldPath)}`);
    out.push(`rename to ${quoteName(newPath)}`);
  }
  if (input.binary) {
    out.push(
      `Binary files ${oldPath === null ? NULL_PATH : quoteName(`a/${oldPath}`)} and ${
        newPath === null ? NULL_PATH : quoteName(`b/${newPath}`)
      } differ`,
    );
  } else if (input.hunks.length > 0) {
    out.push(`--- ${oldPath === null ? NULL_PATH : quoteName(`a/${oldPath}`)}`);
    out.push(`+++ ${newPath === null ? NULL_PATH : quoteName(`b/${newPath}`)}`);
    for (const hunk of input.hunks) out.push(...hunk);
  }
  return `${out.join('\n')}\n`;
}
