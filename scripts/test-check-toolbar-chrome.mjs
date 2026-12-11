/**
 * `check-toolbar-chrome.mjs` must still be able to fail: each rule against the hand-made chrome it was written for (the shapes the app
 * had before it moved to Bloom's toolbar), and the toolbar declared the Bloom way passing.
 */
import assert from 'node:assert/strict';
import { findProblems, inScope } from './check-toolbar-chrome.mjs';

const rules = (path, text) => findProblems(path, text).map((p) => p.rule);
const screen = 'packages/native/components/example/Example.bloom';

const cases = [
  [
    'a screen that hands dismiss() to its toolbar',
    `    ScrollView { Text("x") }
    .topToolbar(TopToolbar("").onBack { dismiss() })`,
    ['back-is-the-routers'],
  ],
  [
    'a screen that takes onBack to hand on',
    `public struct Exchange: View {
  public let onBack: () -> Void
}`,
    ['back-is-the-routers'],
  ],
  [
    'a back glyph of its own',
    `        .toolbarLeading(
          Button(Icon(selection.isEmpty ? .arrowLeft : .close)).onPress { back() },
        )`,
    ['back-is-the-routers'],
  ],
  [
    'a menu button of its own',
    `      Button(Icon(.menuLine)).onPress { open() }`,
    ['one-menu-button'],
  ],
  [
    'an edge on the content under a toolbar declared above it',
    `    SuggestionStack(cards, options)
    .topToolbarPlacement(.overlay)
    .scrollEdge(.soft)
    .underlay(AmbientField({ intensity: 1.0 }))`,
    ['edge-with-its-toolbar'],
  ],
  [
    'a row made into a top toolbar',
    `    HStack(alignment: .center, spacing: .sm) {
      Button(Icon(.close)).label(cancel).onPress { onCancel() }
      Text(title).font(.headline).weight(.semibold).lines(1).grow()
    }`,
    ['no-hand-made-bar'],
  ],
  [
    'the toolbar declared the Bloom way',
    `    ScrollView { Text("x") }
    .topToolbar(
      TopToolbar(text.title)
        .toolbarLeading(Button(Icon(.share)).label(share))
        .toolbar(Button(Icon(.add)).label(add)),
    )
    // The edge is the toolbar's.
    .scrollEdge(.soft)`,
    [],
  ],
  [
    'a box holding room under an overlaid toolbar',
    `      ZStack {}.frame(width: .full, height: CHAT_HEADER_SPACE)`,
    ['no-spacer-box'],
  ],
  [
    'a box that paints (a dot, a placeholder) is a shape, not room',
    `        ZStack {}
        .frame(width: 8, height: 8)
        .background(.muted)`,
    [],
  ],
  [
    'the menu on a conversation pushed over another screen (Back and the menu together)',
    `struct GemieThreadChat: View {
  var body: some View {
    GemieChat(store: chat, leading: { MenuButton() })
  }
}`,
    ['menu-on-roots'],
  ],
  [
    'the menu on a tab’s root',
    `struct ActivityScreen: View {
  var body: some View {
    List {}.topToolbar(TopToolbar(title).toolbarLeading(MenuButton()))
  }
}`,
    [],
  ],
  ['an edge on the toolbar node itself', `      TopToolbar(title)\n        .scrollEdge(.none)`, []],
  [
    'a one-line chain',
    `    ScrollView { Rows() }.topToolbar(TopToolbar(title)).scrollEdge(.soft)`,
    [],
  ],
];

let failures = 0;
for (const [name, text, expected] of cases) {
  try {
    assert.deepEqual(rules(screen, text), expected);
    console.log(`ok: ${name}`);
  } catch {
    failures++;
    console.error(
      `FAIL: ${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(rules(screen, text))}`,
    );
  }
}
assert.equal(inScope('packages/native/components/shell/MenuButton.web.bloom'), true);
assert.equal(inScope('packages/native/components/shell/MenuButton.test.bloom'), false);
assert.equal(inScope('packages/native/.bloom/dom/x.bloom'), false);
assert.deepEqual(
  rules('packages/native/components/shell/MenuButton.bloom', 'Button(Icon(.menuLine))'),
  [],
);
if (failures > 0) {
  console.error(`\ncheck-toolbar-chrome is not behaving: ${failures} case(s) failed.`);
  process.exit(1);
}
console.log('\ncheck-toolbar-chrome: every case behaved — it can still fail, and still passes.');
