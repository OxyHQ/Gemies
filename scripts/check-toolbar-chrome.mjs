/**
 * A screen's chrome is Bloom's toolbar, never one made by hand.
 *
 * Every screen of the Bloom app (packages/native) and of the SDK's views it draws (packages/sdk/bloom) declares its top toolbar with
 * Bloom's `TopToolbar` / `.topToolbar(…)` (or `.title(…)`): its title, its leading and trailing items, its presentation and its edge.
 * Bloom draws Back where the stack has a screen under it (Bloom's docs/toolbar-contract.md §1) and the shell's menu button is the app's
 * one `MenuButton`. Rules, each with why:
 *
 *  1. back-is-the-routers: no `.onBack`, no `onBack` a screen takes to hand on, and no `Icon(.arrowLeft…)` button. A screen that draws its own Back draws a second one, or a
 *     solid button where the stack's glass island belongs (the exchange's did); one that hands `dismiss()` to `.onBack` repeats what
 *     the router does.
 *  2. one-menu-button: `Icon(.menuLine)` only in `components/shell/MenuButton*.bloom`, the shell's nav button every toolbar leads with.
 *  3. edge-with-its-toolbar: `.scrollEdge(…)` on the chain that declares the toolbar (`.topToolbar(…)`, `.title(…)`, or a `TopToolbar`
 *     node). On a view with no toolbar of its own the runtime makes a second, empty toolbar for it, and the visible one keeps its
 *     default edge: Alia's welcome had its title over the cards with no edge at all.
 *  4. no-hand-made-bar: no row (`HStack`) holding a close or back glyph button beside a headline title: that is a top toolbar made by
 *     hand. `.toolbarLeading`/`.toolbar` items of a `TopToolbar` are where those go.
 *  5. no-spacer-box: no empty `ZStack {}` given a size (`.frame`, `.grow`) and nothing to paint: room held by a box is not flow. Content clears an
 *     overlaid toolbar through Bloom's placement (the default keeps it under the toolbar, a stacked title included), not a box of the app's.
 *  6. menu-on-roots: the shell's `MenuButton()` only in the screens listed in MENU_ROOTS (the tabs' roots and the menu's destinations, which
 *     hide Back). A screen pushed over another has Bloom's Back there; Back and the menu together are two ways out, and the original's
 *     conversation toolbar had Back alone.
 *
 * A known exception is listed in ALLOWED with the reason it stays; an entry that no longer matches fails, so the list cannot rot.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOTS = ['packages/native/', 'packages/sdk/bloom/'];

/** `path` → the rules it may break, each with why. */
export const ALLOWED = {
  'packages/sdk/bloom/components/gemie-chat/CameraSheet.bloom': {
    'back-is-the-routers':
      'the camera sheet’s own controls over the viewfinder (a sheet: its chrome is the BottomSheet’s)',
    'no-spacer-box':
      'the camera sheet’s controls row over the viewfinder (a sheet: its chrome is the BottomSheet’s)',
  },
  'packages/native/components/drawer/Drawer.bloom': {
    'no-hand-made-bar':
      'the drawer’s selection bar fills Bloom Sidebar’s contextualTopToolbar slot; the sidebar is not a screen and draws no selection toolbar of its own yet',
  },
};

/** The views that may lead their toolbar with the shell's menu: a tab's root or a destination of the menu (which hides Back). */
export const MENU_ROOTS = new Set([
  'AliaContent', // Alia's tab (`/`)
  'AliaWelcome', // Alia's tab signed out
  'GemiesContent', // the Gemies tab (`/gemies`)
  'ActivityScreen', // the Activity tab (`/notifications`)
  'CatalogueScreen', // the catalogue, a destination of the menu (`/agents`)
  'ConnectorsCatalogue', // the connectors store, a destination of the menu (`/connectors`)
  'MenuButton', // the button itself
]);

/** What paints a view (a box with one of these is a shape, not room). */
const PAINT = /\.(?:background|border|corner|glass|ring|fill|overlay|stroke|shadow)\(/;

/** Whether `path` is a screen source the rules read. */
export function inScope(path) {
  return (
    ROOTS.some((root) => path.startsWith(root)) &&
    path.endsWith('.bloom') &&
    !path.endsWith('.test.bloom') &&
    !path.includes('/.bloom/')
  );
}

const indent = (line) => line.length - line.trimStart().length;

/** The lines of the modifier chain `index` is in: the base view's line and every line at the chain's indentation that is a modifier (`.`) or closes one. */
function chainLines(lines, index) {
  const own = indent(lines[index]);
  const out = [lines[index]];
  for (let i = index - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('//')) continue;
    if (indent(line) > own) continue;
    out.push(line);
    if (indent(line) < own || !/^[.)}\]]/.test(line.trimStart())) break;
  }
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('//') || indent(line) > own) continue;
    if (indent(line) < own || !/^[.)}\]]/.test(line.trimStart())) break;
    out.push(line);
  }
  return out;
}

/** The text of the block that opens on line `index` (to the line back at its indentation). */
function blockText(lines, index) {
  const own = indent(lines[index]);
  const out = [lines[index]];
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && indent(line) <= own) {
      out.push(line);
      break;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** The rules `text` (the source of `path`) breaks: `{ rule, line, text }` each. */
export function findProblems(path, text) {
  const lines = text.split('\n');
  const problems = [];
  const say = (rule, i) => problems.push({ rule, line: i + 1, text: lines[i].trim() });
  let view = '';
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    const declared = /^\s*(?:public\s+|private\s+)?struct\s+(\w+)/.exec(code);
    if (declared) view = declared[1];
    if (/\bMenuButton\(\)/.test(code) && !MENU_ROOTS.has(view)) say('menu-on-roots', i);
    if (/\bZStack\s*\{\s*\}/.test(code)) {
      const chain = chainLines(lines, i).join('\n');
      if (/\.(?:frame|grow)\(/.test(chain) && !PAINT.test(chain)) say('no-spacer-box', i);
    }
    if (/\.onBack\b|\b(?:let|var) onBack\b/.test(code) || /Icon\([^)\n]*\.arrowLeft/.test(code))
      say('back-is-the-routers', i);
    if (
      /Icon\(\s*\.menuLine\s*\)/.test(code) &&
      !/components\/shell\/MenuButton[^/]*\.bloom$/.test(path)
    )
      say('one-menu-button', i);
    if (/\.scrollEdge\(/.test(code)) {
      const chain = chainLines(lines, i).join('\n');
      if (!/\.topToolbar\(|\.title\(|TopToolbar\(/.test(chain)) say('edge-with-its-toolbar', i);
    }
    if (/^\s*HStack\b/.test(code)) {
      const block = blockText(lines, i);
      const glyph = /Button\(\s*Icon\(\s*\.(?:close|arrowLeft\w*|menuLine)\s*\)/.test(block);
      const headline = /Text\([^\n]*\)\s*\.font\(\s*\.(?:headline|title\d?)\s*\)/.test(block);
      if (glyph && headline) say('no-hand-made-bar', i);
    }
  });
  return problems;
}

function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(inScope);
  const failures = [];
  const used = new Set();
  for (const path of files) {
    for (const problem of findProblems(
      path,
      readFileSync(new URL(path, `file://${root}`), 'utf8'),
    )) {
      if (ALLOWED[path]?.[problem.rule]) {
        used.add(`${path}#${problem.rule}`);
        continue;
      }
      failures.push(`${path}:${problem.line} ${problem.rule}: ${problem.text}`);
    }
  }
  for (const [path, rules] of Object.entries(ALLOWED)) {
    for (const rule of Object.keys(rules)) {
      if (!used.has(`${path}#${rule}`))
        failures.push(`${path} ${rule}: listed in ALLOWED but no longer found; remove the entry`);
    }
  }
  if (failures.length > 0) {
    console.error('A screen’s chrome is Bloom’s toolbar (scripts/check-toolbar-chrome.mjs):');
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
  }
  console.log(`check-toolbar-chrome: ${files.length} screen sources use Bloom's toolbar.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
