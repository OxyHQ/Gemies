/**
 * Real published Bloom/Services sidebar interactions over the fixture-only route.
 * Build first: EXPO_PUBLIC_ALIA_FIXTURES=1 bunx expo export --platform web --output-dir dist-fixtures
 * Run: bun run visual:sidebar [export-directory]. No auth/network interception or server mutations.
 */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveExport } from './server.mjs';
import { verifyComposerEmojiPicker } from './composer-emoji.mjs';
import { verifyComposerSuggestions } from './composer-suggestions.mjs';
import { verifyConversationCarousel } from './conversation-carousel.mjs';
import { verifyMessageRunSelection } from './message-run-selection.mjs';
import { verifyRichMessages } from './rich-messages.mjs';
import { chromium } from 'playwright-core';
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const server = await serveExport(resolve(appRoot, process.argv[2] ?? 'dist-fixtures'));
const output = await mkdtemp(join(tmpdir(), 'gemies-sidebar-'));
// A headed browser preserves desktop hover capability; Linux CI can use xvfb-run.
// Use Chromium's software audio sink so the playback clock also advances without a speaker.
const browser = await chromium.launch({ headless: false, args: ['--disable-audio-output'] });
const results = [];

// Observe the real media element, including successful decoding and playback after a user tap.
function observeRingback() {
  const media = new Set();
  window.__fixtureRingbacks = media;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (this.loop && this instanceof HTMLAudioElement) media.add(this);
    return play.apply(this, args);
  };
}

async function waitForRingback(page, playing) {
  await page.waitForFunction(
    (expected) => {
      const tones = Array.from(window.__fixtureRingbacks);
      return (
        tones.length > 0 &&
        tones.some(
          (tone) => !tone.paused && !tone.muted && tone.volume > 0 && tone.currentTime > 0,
        ) === expected
      );
    },
    playing,
    { timeout: 10_000 },
  );
}

async function verifyContextPanelFrame(context, origin) {
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/__fixtures/qa-24`);
    const conversation = page.getByTestId('ai-chat-shell-panels-conversation-surface-bounds');
    const workspace = page.getByTestId('ai-chat-shell-panels-context-surface-bounds');
    const menu = page.getByRole('button', { name: 'More options', exact: true });
    await menu.waitFor();
    const initial = await conversation.boundingBox();
    assert.ok(initial && initial.y > 0, 'The conversation opens inside the desktop frame');
    const bottomGap = page.viewportSize().height - initial.y - initial.height;
    assert.ok(Math.abs(initial.y - bottomGap) <= 1);

    await menu.click();
    await page.getByRole('menuitem', { name: 'Show panel', exact: true }).click();
    const hide = workspace.getByRole('button', { name: 'Hide panel', exact: true });
    await hide.click({ trial: true });
    const [chat, panel] = await Promise.all([conversation.boundingBox(), workspace.boundingBox()]);
    assert.ok(chat && panel && chat.width < initial.width && panel.width > 0);
    assert.ok(Math.abs(panel.y - initial.y) <= 1 && Math.abs(panel.height - initial.height) <= 1);
    const rightGap = page.viewportSize().width - panel.x - panel.width;
    assert.ok(Math.abs(bottomGap - rightGap) <= 1);
    assert.ok(Math.abs(chat.y - panel.y) <= 1 && Math.abs(chat.height - panel.height) <= 1);

    await hide.click();
    await workspace.waitFor({ state: 'hidden' });
    const restored = await conversation.boundingBox();
    assert.ok(restored && Math.abs(restored.y - initial.y) <= 1);
    assert.ok(Math.abs(restored.height - initial.height) <= 1);
  } finally {
    await page.close();
  }
}

// Compare the painted shape with the browser's actual line fragments, including soft wraps.
async function verifyBubbleFitsText(text) {
  const extraWidth = await text.evaluate((element) => {
    let bubble = element;
    while (bubble) {
      const style = getComputedStyle(bubble);
      if (parseFloat(style.borderTopLeftRadius) > 0 && parseFloat(style.paddingLeft) > 0) break;
      bubble = bubble.parentElement;
    }
    if (!bubble) throw new Error('Missing message bubble');
    const style = getComputedStyle(bubble);
    const available =
      bubble.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const lines = new Map();
    const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
      // Pre-wrap spaces may hang past the painted line at a soft wrap.
      for (const word of node.textContent.matchAll(/\S+/gu)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const rect of range.getClientRects()) {
          const line = lines.get(rect.top);
          lines.set(rect.top, {
            start: Math.min(line?.start ?? rect.left, rect.left),
            end: Math.max(line?.end ?? rect.right, rect.right),
          });
        }
      }
    }
    return available - Math.max(...[...lines.values()].map((line) => line.end - line.start));
  });
  assert.ok(Math.abs(extraWidth) < 2, `Spare space after the longest line: ${extraWidth}px`);
}

async function verifyChatComposerLayout(conversation) {
  const bar = conversation.locator('[data-bloom-chat-composer-bar]');
  const capsule = bar.locator('[data-bloom-chat-composer-capsule]');
  const draft = capsule.getByRole('textbox');
  const clip = bar.getByRole('button', { name: 'Add attachment', exact: true });
  const mic = bar.getByRole('button', { name: 'Dictate' });
  const emoji = capsule.getByTestId('gemie-composer-emoji');
  await emoji.waitFor();
  const [field, left, right, input, emojiTarget] = await Promise.all(
    [capsule, clip, mic, draft, emoji].map((el) => el.boundingBox()),
  );
  assert.ok(field && left && right && input && emojiTarget);
  const bottom = (box) => box.y + box.height;
  const center = (box) => box.y + box.height / 2;
  for (const item of [left, right, input, emojiTarget]) {
    assert.ok(Math.abs(center(item) - center(field)) <= 1, 'Controls and text share one center');
  }
  assert.equal(field.height, left.height, 'Touch targets fit within the resting row');
  assert.ok(left.x + left.width < field.x && field.x + field.width < right.x);
  assert.ok(
    Math.abs(bottom(left) - bottom(field)) <= 1 && Math.abs(bottom(right) - bottom(field)) <= 1,
  );
  await draft.fill('Primera línea\nSegunda línea\nTercera línea');
  const send = capsule.getByRole('button', { name: 'Send message' });
  await send.waitFor();
  assert.equal(await mic.count(), 0);
  await capsule.evaluate(
    (el) => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await bar.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    ),
  );
  const [multiline, attachment, action, smile] = await Promise.all(
    [capsule, clip, send, emoji].map((el) => el.boundingBox()),
  );
  assert.ok(multiline && attachment && action && smile);
  assert.ok(
    multiline.height > field.height && Math.abs(bottom(attachment) - bottom(multiline)) <= 1,
  );
  assert.ok(action.x >= smile.x + smile.width && bottom(action) <= bottom(multiline));
  assert.ok(
    Math.abs(center(action) - center(smile)) <= 1,
    'The emoji and send icons share a center',
  );
  await draft.fill('');
  await mic.waitFor();
}

async function verifyReducedMotionCreation(context, origin) {
  const page = await context.newPage();
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${origin}/__fixtures/sidebar`);
    const topToolbar = page.getByTestId('demo-conversation-top-toolbar');
    const dialog = page.getByRole('dialog');
    const open = async (action) => {
      await topToolbar.getByRole('button', { name: 'Open navigation' }).click();
      await page.getByRole('button', { name: 'Create bot or chat' }).last().click();
      await page.getByText(action, { exact: true }).last().click();
    };
    await open('Group chat');
    const names = ['Pepe', 'Mira', 'Luna', 'Sol', 'Noa', 'Kai'];
    for (const name of names) {
      await dialog.getByRole('checkbox', { name, exact: true }).first().click();
    }
    await dialog.getByRole('button', { name: 'Start the group (6)' }).click();
    await topToolbar.getByText(names.join(', '), { exact: true }).waitFor();
    await page.setViewportSize({ width: 320, height: 740 });
    const visual = topToolbar.getByTestId('gemie-participants-visual');
    await visual.getByText('+3', { exact: true }).waitFor();
    const portraits = visual.locator('[data-bloom-vector-avatar], [data-bloom-vector-portrait]');
    await portraits.nth(2).waitFor();
    assert.equal(await portraits.count(), 3);
    const bounds = await Promise.all([
      topToolbar.getByRole('button', { name: 'Open navigation' }).boundingBox(),
      visual.boundingBox(),
      topToolbar.getByTestId('demo-conversation-top-toolbar-title-capsule').boundingBox(),
    ]);
    const [back, group, title] = bounds;
    assert.ok(back && group && title && back.x + back.width < group.x);
    assert.ok(title.x >= 0 && title.x + title.width <= 320);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await open('Build your team');
    const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
    await name.click();
    await name.fill('Mobile team');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  } finally {
    await page.close();
  }
}

async function verifyDemoPlayback(context, origin) {
  const page = await context.newPage();
  try {
    const fixture = `${origin}/__fixtures/sidebar`;
    const thread = page.getByTestId('demo-gemie-conversation');
    const play = thread.getByTestId('demo-play-stream');
    const draft = thread.getByRole('textbox');
    const dots = thread.getByTestId('gemie-writing-dots');
    const firstThought = thread.getByText('Lo he añadido a la lista de comprobaciones.', {
      exact: true,
    });
    const nextThought = thread.getByText(/^Después/);
    const question = thread.getByText('¿Qué queda por comprobar en la demo?', { exact: true });

    await page.goto(fixture);
    await question.waitFor();
    assert.equal(await play.count(), 0);
    await draft.fill('Keep this draft while the example runs');
    await firstThought.waitFor();
    assert.equal(
      await thread.getByRole('button', { name: 'Stop generating', exact: true }).count(),
      0,
    );
    assert.equal(await draft.inputValue(), 'Keep this draft while the example runs');
    const send = thread.getByRole('button', { name: 'Send message', exact: true });
    for (const message of ['One more thing', 'Please also check the group chat']) {
      await draft.fill(message);
      await send.click();
      await thread.getByText(message, { exact: true }).waitFor();
      assert.equal(await draft.inputValue(), '');
    }
    // Each queued turn delivers both of its own bubbles before the scripted meetup resumes.
    await nextThought.nth(2).waitFor();
    assert.equal(await thread.getByText('Tomo nota para la prueba.', { exact: true }).count(), 2);
    await dots.waitFor({ state: 'hidden' });
    assert.equal(await question.count(), 1);

    const lastReply = thread.getByText('Ya puedes probarlo.', { exact: true });
    await draft.fill('A draft before choosing Reply');
    await lastReply.hover();
    await lastReply
      .locator('xpath=ancestor::*[.//*[@aria-label="Reply to message"]][1]')
      .getByRole('button', { name: 'Reply to message', exact: true })
      .click();
    const banner = thread.getByTestId('gemie-composer-reply');
    await banner.getByText('Ya puedes probarlo.', { exact: true }).waitFor();
    assert.ok(await draft.evaluate((field) => field === document.activeElement));
    assert.equal(await draft.inputValue(), 'A draft before choosing Reply');
    await draft.press('Escape');
    await banner.waitFor({ state: 'detached' });
    assert.equal(await draft.inputValue(), 'A draft before choosing Reply');

    await page.goto(`${fixture}?chat=alia`);
    await thread
      .getByTestId('demo-conversation-top-toolbar')
      .getByText('Alia', { exact: true })
      .waitFor();
    const topToolbar = thread.getByTestId('demo-conversation-top-toolbar');
    await thread.getByRole('button', { name: 'Stop generating', exact: true }).click();
    const voiceAction = { name: 'Start voice', exact: true };
    const voice = thread.getByRole('button', voiceAction);
    assert.equal(await topToolbar.getByRole('button', voiceAction).count(), 0);
    assert.equal(await thread.locator('[data-bloom-chat-composer-bar]').count(), 0);
    const [voiceBox, draftBox] = await Promise.all([voice.boundingBox(), draft.boundingBox()]);
    assert.ok(voiceBox && draftBox);
    const voiceCenter = voiceBox.y + voiceBox.height / 2;
    const fieldCenter = draftBox.y + draftBox.height / 2;
    assert.ok(Math.abs(voiceCenter - fieldCenter) < 20);
    await voice.click();
    await thread.getByText('Voice mode demo', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__fixtureRingbacks.size), 0);
    assert.equal(await page.getByTestId('gemie-call-screen').count(), 0);
    await thread.getByRole('button', { name: 'End voice session' }).click();
    await draft.waitFor();

    await page.goto(`${fixture}?demo=stream`);
    await question.waitFor();
    await nextThought.waitFor();
    await dots.waitFor({ state: 'hidden' });
    assert.equal(await question.count(), 1);
    assert.equal(await firstThought.count(), 1);
    await page
      .locator('[data-testid="sidebar-tree-item-fixture-1"]:visible')
      .last()
      .click({
        position: { x: 125, y: 20 },
      });
    await thread
      .getByTestId('demo-conversation-top-toolbar')
      .getByText('Mira', { exact: true })
      .waitFor();
    await question.waitFor();
    assert.equal(await play.count(), 0);
    assert.equal(await question.count(), 1);
  } finally {
    await page.close();
  }
}

try {
  for (const touch of [false, true]) {
    const context = await browser.newContext({
      viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      isMobile: touch,
      hasTouch: touch,
      colorScheme: touch ? 'dark' : 'light',
      locale: 'en-US',
    });
    await context.addInitScript(observeRingback);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.origin}/__fixtures/sidebar`);
    const capabilities = await page.evaluate(() => ({
      hover: matchMedia('(hover: hover)').matches,
      finePointer: matchMedia('(pointer: fine)').matches,
      coarsePointer: matchMedia('(pointer: coarse)').matches,
    }));
    assert.equal(capabilities.hover, !touch);
    assert.equal(capabilities.finePointer, !touch);
    assert.equal(capabilities.coarsePointer, touch);
    await page.waitForFunction(() => window.__aliaFixture?.sidebar);
    const conversation = page.getByTestId('demo-gemie-conversation');
    await conversation
      .getByTestId('demo-conversation-top-toolbar')
      .getByText('Pepe', { exact: true })
      .waitFor();
    assert.equal(await conversation.getByText('Mira', { exact: true }).count(), 0);
    assert.equal(await conversation.getByText(/Mira is (working|typing)/).count(), 0);
    const draft = conversation.getByRole('textbox');
    await verifyChatComposerLayout(conversation);
    const linkCard = conversation.getByRole('link', { name: 'Gemies', exact: true }).first();
    const cover = linkCard.locator('img').first();
    await cover.evaluate((image) => image.decode());
    assert.ok(await cover.evaluate((image) => image.naturalWidth > 0));
    const containingBubble = linkCard.locator('xpath=ancestor::*[@data-bloom-message-bubble][1]');
    const [cardBounds, bubbleBounds] = await Promise.all([
      linkCard.boundingBox(),
      containingBubble.boundingBox(),
    ]);
    assert.ok(cardBounds && bubbleBounds);
    assert.ok(cardBounds.x >= bubbleBounds.x - 1);
    assert.ok(cardBounds.x + cardBounds.width <= bubbleBounds.x + bubbleBounds.width + 1);
    await verifyMessageRunSelection(page, conversation, { touch });
    await verifyComposerEmojiPicker(conversation);
    await draft.fill('Keep this draft');
    const chatTopToolbar = conversation.getByTestId('demo-conversation-top-toolbar');
    const backButton = chatTopToolbar.getByRole('button', { name: 'Open navigation' });
    const callButton = chatTopToolbar.getByRole('button', { name: 'Start voice call' });
    const portrait = chatTopToolbar.getByTestId('gemie-participants-visual');
    const capsule = chatTopToolbar.getByTestId('demo-conversation-top-toolbar-title-capsule');
    const conversationPanel = page.getByTestId('ai-chat-shell-panels-conversation-surface-bounds');
    const [backBox, phoneBox, avatarBox] = await Promise.all(
      [backButton, callButton, portrait].map((element) => element.boundingBox()),
    );
    assert.ok(backBox && phoneBox && avatarBox);
    const centerY = (box) => box.y + box.height / 2;
    assert.ok(Math.abs(centerY(backBox) - centerY(phoneBox)) <= 1);
    assert.ok(avatarBox.y + avatarBox.height > backBox.y + backBox.height);
    if (!touch) {
      const logo = await page.getByTestId('sidebar-logo').filter({ visible: true }).boundingBox();
      assert.ok(logo && Math.abs(centerY(backBox) - centerY(logo)) <= 1);
    }
    const checkIdentityTopToolbar = async (kind) => {
      await portrait
        .locator('svg[viewBox]')
        .nth(kind === 'group' ? 2 : 0)
        .waitFor();
      // Choosing a group closes the animated drawer before the panel returns to full height.
      if (touch) {
        await page.waitForFunction(
          (panel) => panel.getBoundingClientRect().top === 0,
          await conversationPanel.elementHandle(),
        );
      }
      const [panel, back, visual, label] = await Promise.all(
        [conversationPanel, backButton, portrait, capsule].map((element) => element.boundingBox()),
      );
      assert.ok(panel && back && visual && label);
      const viewport = page.viewportSize();
      const bottomGap = viewport.height - panel.y - panel.height;
      const rightGap = viewport.width - panel.x - panel.width;
      if (touch) {
        assert.equal(panel.y, 0, 'The closed mobile chat fills the viewport');
      } else {
        assert.ok(panel.y > 0, 'The desktop conversation panel keeps its top gutter');
      }
      assert.ok(Math.abs(panel.y - bottomGap) <= 1, 'Top and bottom panel gutters match');
      assert.ok(Math.abs(panel.y - rightGap) <= 1, 'The outer corner has equal gutters');
      assert.ok(Math.abs(back.y - panel.y - (touch ? 12 : 8)) <= 1);
      assert.ok(Math.abs(back.y - visual.y) <= 1);
      assert.equal(visual.width, 80);
      assert.equal(visual.height, 80);
      assert.ok(Math.abs(visual.x + visual.width / 2 - label.x - label.width / 2) <= 1);
      const overlap = visual.y + visual.height - label.y;
      assert.ok(overlap > 0 && overlap <= visual.height / 4);
      assert.equal(await capsule.locator('svg').count(), 0);
      if (touch) {
        await page.screenshot({ path: `${output}/touch-dark-top-toolbar-${kind}.png` });
      }
    };
    await checkIdentityTopToolbar('direct');
    assert.equal(await chatTopToolbar.getByRole('button', { name: 'Invite' }).count(), 0);
    const call = page.getByTestId('gemie-call-screen');
    const pill = page.getByTestId('gemie-call-pill');
    const restore = pill.getByTestId('gemie-call-pill-expand');
    const mute = call.getByTestId('gemie-call-screen-controls-mute');
    const audioOutputButton = call.getByTestId('gemie-call-screen-controls-output');
    const min = call.getByTestId('gemie-call-screen-minimise');
    const end = call.getByTestId('gemie-call-screen-controls-end');
    const conversationBounds = await conversation.boundingBox();
    await callButton.click();
    await call.waitFor();
    const callBounds = await call.boundingBox();
    assert.ok(conversationBounds && callBounds);
    if (touch) {
      const viewport = page.viewportSize();
      assert.equal(callBounds.width, viewport.width);
      assert.equal(callBounds.height, viewport.height);
      const windowFill = await page
        .getByTestId('gemie-call-window')
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      assert.notEqual(windowFill, 'rgba(0, 0, 0, 0)', 'The detached call window owns its canvas');
    } else {
      for (const edge of ['x', 'y', 'width', 'height']) {
        assert.ok(Math.abs(callBounds[edge] - conversationBounds[edge]) <= 1, edge);
      }
      await page
        .getByTestId('conversation-sidebar-toolbar')
        .getByRole('button', { name: 'Search chats', exact: true })
        .click({ trial: true });
      assert.ok(
        await call.evaluate((element) => Boolean(element.closest('[data-bloom-panel-content]'))),
      );
      assert.ok(
        await chatTopToolbar.evaluate((element) => {
          const covered = element.closest('[inert]');
          return covered != null && getComputedStyle(covered).opacity === '0';
        }),
        'The covered chat is kept mounted out of sight',
      );
    }
    assert.equal(
      await call.evaluate((element) => getComputedStyle(element).backgroundColor),
      'rgba(0, 0, 0, 0)',
      'The call draws its waves on the host surface',
    );
    assert.ok(await mute.isDisabled());
    assert.ok(await audioOutputButton.isDisabled());
    const callStatus = call.getByTestId('gemie-call-screen-status');
    assert.match(await callStatus.innerText(), /calling/i);
    const statusStyle = await callStatus.evaluate((element) => {
      const { fontSize, lineHeight } = getComputedStyle(element);
      return [fontSize, lineHeight];
    });
    assert.deepEqual(statusStyle, ['24px', '34px'], "The call uses Bloom's title-1 text step");
    for (const action of [mute, audioOutputButton, end]) {
      const button = await action.boundingBox();
      assert.ok(button && button.y >= callBounds.y);
      assert.ok(
        button.y + button.height <= callBounds.y + callBounds.height,
        'Call action visible above the bottom edge',
      );
    }
    await waitForRingback(page, true);
    await end.click();
    await waitForRingback(page, false);
    await call.waitFor({ state: 'hidden' });
    assert.equal(await draft.inputValue(), 'Keep this draft');

    await callButton.click();
    await call.waitFor();
    await waitForRingback(page, true);
    await min.click();
    const callBackdrop = conversation.getByTestId('gemie-minimised-call-backdrop');
    await callBackdrop.locator('svg').first().waitFor();
    const wavesMoving = await callBackdrop.evaluate(async (layer) => {
      const transforms = () =>
        Array.from(layer.querySelectorAll('div'), (item) => getComputedStyle(item).transform)
          .filter((transform) => transform !== 'none')
          .join('|');
      const initial = transforms();
      for (let frame = 0; frame < 30; frame++) {
        await new Promise(requestAnimationFrame);
        if (transforms() !== initial) return true;
      }
      return false;
    });
    assert.ok(wavesMoving, 'The call waves keep moving behind the conversation');
    await restore.waitFor();
    assert.equal(await call.isVisible(), false);
    assert.equal(await draft.inputValue(), 'Keep this draft');
    assert.equal(
      await conversation.getByRole('button', { name: 'Dictate', exact: true }).count(),
      0,
    );
    const [pillBox, textBox] = await Promise.all([pill.boundingBox(), draft.boundingBox()]);
    assert.ok(pillBox && textBox && pillBox.y + pillBox.height <= textBox.y);
    assert.ok(await pill.getByTestId('gemie-call-pill-mute').isDisabled());
    await draft.fill('Edited during the call');
    await restore.click();
    await callBackdrop.waitFor({ state: 'detached' });
    await call.waitFor();
    await mute.click({ timeout: 15_000 });
    await waitForRingback(page, false);
    assert.equal(await mute.getAttribute('aria-pressed'), 'true');
    await audioOutputButton.click();
    assert.equal(await audioOutputButton.getAttribute('aria-pressed'), 'true');
    await min.click();
    await callBackdrop.locator('svg').first().waitFor();
    const pillMute = pill.getByTestId('gemie-call-pill-mute');
    assert.equal(await pillMute.getAttribute('aria-pressed'), 'true');
    await pillMute.click();
    assert.equal(await pillMute.getAttribute('aria-pressed'), 'false');
    await pill.getByTestId('gemie-call-pill-end').click();
    await pill.waitFor({ state: 'hidden' });
    await callBackdrop.waitFor({ state: 'detached' });
    await call.waitFor({ state: 'hidden' });
    assert.equal(await draft.inputValue(), 'Edited during the call');
    await conversation.getByRole('button', { name: /2 messages with Mira/i }).click();
    const exchange = page.getByTestId('demo-gemie-transcript');
    await exchange.getByText('Mira', { exact: true }).waitFor();
    await exchange.getByText('Pepe', { exact: true }).waitFor();
    const segments = exchange.getByTestId('gemie-exchange-bubble');
    await segments.nth(1).waitFor();
    const more = segments.first().getByRole('button', { name: 'More message actions' });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Select message' }).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await more.evaluate((control) => document.activeElement === control));
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Select message' }).click();
    await segments.nth(1).getByRole('checkbox').click();
    assert.equal(await segments.getByRole('checkbox', { checked: true }).count(), 2);
    await segments.nth(1).getByRole('checkbox').click();
    await segments.first().getByRole('checkbox').click();
    assert.equal(await conversation.getByRole('textbox').count(), 0);
    await exchange.getByRole('button', { name: 'Back', exact: true }).click();
    assert.equal(await draft.inputValue(), 'Edited during the call');
    await draft.fill('');
    if (touch) {
      const frame = page.getByTestId('ai-chat-shell-reveal-page');
      const closed = await frame.boundingBox();
      assert.equal(closed.y, 0);
      assert.equal(closed.height, page.viewportSize().height);
      await page.getByRole('button', { name: 'Open navigation', exact: true }).last().click();
      await page.waitForFunction(() => {
        const rect = document
          .querySelector('[data-testid="ai-chat-shell-reveal-page"]')
          .getBoundingClientRect();
        return rect.top >= 11.5 && innerHeight - rect.bottom >= 11.5;
      });
      const open = await frame.boundingBox();
      assert.ok(Math.abs(open.y - (closed.height - open.y - open.height)) <= 1);
    }
    const row = (id) =>
      page.locator(`[data-testid="sidebar-tree-item-fixture-${id}"]:visible`).last();
    const check = (id) => row(id).getByRole('checkbox');
    const events = () => page.evaluate(() => window.__aliaFixture.sidebar.events());
    const navigation = async () => (await events()).filter((e) => e.startsWith('navigate:'));
    const button = (name) =>
      page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
    const checkToolbar = async () => {
      const bottomToolbar = page
        .getByTestId('conversation-sidebar-bottom-toolbar')
        .filter({ visible: true });
      const tools = ['Search chats', 'Devices', 'New'].map((name) =>
        bottomToolbar.getByRole('button', { name, exact: true }),
      );
      await tools[0].click({ trial: true });
      const bounds = await Promise.all(tools.map((tool) => tool.boundingBox()));
      assert.ok(
        bounds.every(Boolean),
        'New, search and the account slot must be visible in the bottom toolbar',
      );
      assert.ok(
        bounds.every(
          (rect) => Math.abs(rect.y + rect.height / 2 - bounds[0].y - bounds[0].height / 2) < 1,
        ),
      );
      const offset = await tools[0].evaluate((button) => {
        const icon = button.querySelector('svg').getBoundingClientRect();
        const search = button.getBoundingClientRect();
        return [
          icon.x + icon.width / 2 - (search.x + search.width / 2),
          icon.y + icon.height / 2 - (search.y + search.height / 2),
        ];
      });
      assert.ok(
        offset.every((value) => Math.abs(value) < 1),
        JSON.stringify(offset),
      );
    };
    await page.evaluate(() => {
      window.__sidebarTouchTrace = [];
      for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click']) {
        document.addEventListener(
          type,
          (e) =>
            window.__sidebarTouchTrace.push({
              type,
              target: e.target.closest?.('[data-bloom-list-row]')?.getAttribute('data-testid'),
              prevented: e.defaultPrevented,
            }),
          { capture: true, passive: true },
        );
      }
    });
    const longPress = async (target) => {
      await target.click({ trial: true });
      await page.evaluate(() => {
        window.__sidebarTouchTrace = [];
      });
      const trigger = await target.locator('[data-bloom-list-link]').elementHandle();
      const r = await target.boundingBox();
      const point = { x: r.x + 100, y: r.y + r.height / 2 };
      const hit = () =>
        page.evaluate(
          ({ x, y }) =>
            document
              .elementFromPoint(x, y)
              ?.closest('[data-bloom-list-row]')
              ?.getAttribute('data-testid'),
          point,
        );
      const before = await hit();
      assert.equal(before, await target.getAttribute('data-testid'));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [point],
      });
      await page.waitForTimeout(750);
      console.log('Touch target', {
        before,
        held: await hit(),
        rect: r,
        after: await target.boundingBox(),
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(100);
      console.log(
        'Touch events',
        await page.evaluate(() => window.__sidebarTouchTrace),
        'trigger connected',
        await trigger.evaluate((el) => el.isConnected),
      );
      await cdp.detach();
    };
    await row(0).waitFor({ state: 'visible' });
    await checkToolbar();
    const pins = page.locator(
      '[data-testid="pinned-gemies"]:visible [data-testid^="pinned-gemie-"]',
    );
    assert.equal(await pins.count(), 4);
    const headings = ['Pinned Gemies', 'Your Gemies', 'Chats'].map((name) =>
      page.getByRole('heading', { level: 2, name, exact: true }).filter({ visible: true }),
    );
    const headingStyles = await Promise.all(
      headings.map((heading) =>
        heading.evaluate((el) => {
          const css = getComputedStyle(el);
          return [
            Math.round(el.getBoundingClientRect().left),
            css.color,
            css.fontFamily,
            css.fontSize,
            css.fontWeight,
            css.lineHeight,
          ];
        }),
      ),
    );
    for (const style of headingStyles.slice(1)) assert.deepEqual(style, headingStyles[0]);
    const verifyPinHover = async () => {
      const pin = page.getByTestId('pinned-gemie-fixture-1').filter({ visible: true });
      const portrait = pin.locator('[data-bloom-vector-avatar][aria-busy="false"]');
      await portrait.waitFor();
      const resting = await portrait.elementHandle();
      await pin.hover();
      assert.ok(
        await portrait.evaluate((node, initial) => node === initial, resting),
        'Hover keeps the original pinned Gemie mounted',
      );
      await page.mouse.move(800, 650);
      assert.ok(await portrait.evaluate((node, initial) => node === initial, resting));
      await resting.dispose();
    };
    if (!touch) {
      await verifyPinHover();
      for (const id of [4, 5]) {
        await row(id).click({ button: 'right' });
        const menu = page.getByTestId(`sidebar-tree-item-fixture-${id}-context`);
        await menu.getByRole('menuitem', { name: 'Pin Gemie', exact: true }).click();
        await menu.waitFor({ state: 'hidden' });
      }
      assert.equal(await pins.count(), 6);
      const firstTile = await pins.nth(0).boundingBox();
      const thirdTile = await pins.nth(2).boundingBox();
      const fourthTile = await pins.nth(3).boundingBox();
      assert.equal(firstTile.y, thirdTile.y);
      assert.equal(firstTile.x, fourthTile.x);
      assert.ok(fourthTile.y >= firstTile.y + firstTile.height);
      for (const id of [4, 5]) {
        await row(id).click({ button: 'right' });
        const menu = page.getByTestId(`sidebar-tree-item-fixture-${id}-context`);
        await menu.getByRole('menuitem', { name: 'Unpin Gemie', exact: true }).click();
        await menu.waitFor({ state: 'hidden' });
      }
      assert.equal(await pins.count(), 4);
    }
    await page.waitForTimeout(600);
    assert.equal(await page.getByRole('button', { name: /Options for/ }).count(), 0);
    assert.equal(await check(0).getAttribute('aria-checked'), 'false');
    const fixedTopToolbar = page.getByTestId('sidebar-fixed-top-toolbar').filter({ visible: true });
    const topToolbar = fixedTopToolbar.getByTestId('sidebar-top-toolbar');
    const topToolbarBar = topToolbar.getByTestId('sidebar-top-toolbar-bar');
    await topToolbarBar.waitFor();
    await topToolbar.getByTestId('sidebar-logo').click({ trial: true });
    assert.ok(
      await topToolbar
        .getByRole('button')
        .evaluateAll(
          (controls) =>
            controls.length >= 2 && controls.every((el) => el.matches('button.bloom-btn')),
        ),
      'The brand and the panel command both use Bloom Button',
    );
    assert.equal(await topToolbar.innerText(), 'Gemies');
    const mountedTopToolbar = await topToolbar.elementHandle();
    const topToolbarLayout = async () => {
      const toolbarButton = button('Search chats');
      const [container, bar, tool] = await Promise.all([
        fixedTopToolbar.boundingBox(),
        topToolbar.boundingBox(),
        toolbarButton.boundingBox(),
      ]);
      assert.ok(container && bar && tool);
      assert.ok(bar.y + bar.height <= tool.y + 1, 'The tools sit below the top toolbar');
      return [bar.y - container.y, bar.height, tool.y - container.y];
    };
    const restingLayout = await topToolbarLayout();
    const checkTopToolbar = async (title, expectedTopToolbar = mountedTopToolbar) => {
      assert.equal(await fixedTopToolbar.getByTestId('sidebar-top-toolbar').count(), 1);
      if (expectedTopToolbar)
        assert.ok(
          await topToolbar.evaluate((node, initial) => node === initial, expectedTopToolbar),
        );
      assert.equal(await topToolbar.innerText(), title);
      const controls = topToolbar.getByRole('button');
      assert.ok((await controls.count()) >= 2);
      assert.ok(
        await controls.evaluateAll((elements) =>
          elements.every((el) => el.matches('button.bloom-btn')),
        ),
        'Every interactive sidebar-top-toolbar control uses a Bloom Button',
      );
      const escapedActions = await topToolbar.evaluate((element) => {
        const bar = element.getBoundingClientRect();
        return [...element.querySelectorAll('button,[role="button"]')]
          .filter((action) => {
            const rect = action.getBoundingClientRect();
            return rect.width > 0 && (rect.left < bar.left - 1 || rect.right > bar.right + 1);
          })
          .map((action) => action.getAttribute('aria-label') ?? action.textContent);
      });
      assert.deepEqual(escapedActions, [], 'Every topToolbar action stays inside the sidebar');
      const layout = await topToolbarLayout();
      assert.ok(
        layout.every((value, i) => Math.abs(value - restingLayout[i]) <= 1),
        JSON.stringify({ restingLayout, layout }),
      );
    };
    const selectionOpacity = (target) =>
      target.locator('[data-bloom-list-selection]').evaluate((el) => getComputedStyle(el).opacity);
    const verifyAvatarHover = async (id) => {
      const target = row(id);
      const identity = target.locator('[data-bloom-list-identity]');
      await identity.hover();
      await page.waitForFunction(
        (node) => getComputedStyle(node).opacity === '1',
        await target.locator('[data-bloom-list-selection]').elementHandle(),
      );
      assert.equal(await target.getByRole('checkbox').getAttribute('aria-checked'), 'false');
      assert.equal(
        await identity
          .locator('[data-bloom-list-portrait]')
          .evaluate((el) => getComputedStyle(el).opacity),
        '0',
      );
      const solid = await target.getByRole('checkbox').evaluate((check) => {
        const paint = [...check.querySelectorAll('path, div')].find((element) => {
          const style = getComputedStyle(element);
          return element.tagName.toLowerCase() === 'path'
            ? style.fill !== 'none'
            : parseFloat(style.borderTopLeftRadius) > 0 &&
                !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor);
        });
        if (!paint) return false;
        for (let el = paint; el && el !== check; el = el.parentElement) {
          const style = getComputedStyle(el);
          if (Number(style.opacity) !== 1 || Number.parseFloat(style.borderTopWidth) > 0)
            return false;
        }
        return true;
      });
      assert.ok(solid, 'Hover paints the full circle or Gemie silhouette');
      await page.mouse.move(800, 650);
      assert.equal(await selectionOpacity(target), '0');
    };
    assert.equal(await selectionOpacity(row(0)), '0');
    if (!touch) {
      for (const id of ['product-team', 5, 0, 'person-alex']) await verifyAvatarHover(id);
      await row(0).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      assert.equal((await events()).filter((e) => e === 'edit:fixture-0').length, 1);
      assert.equal((await navigation()).length, 0);
      await page.mouse.move(800, 650);
    }
    if (touch) await longPress(row(0));
    else await row(0).locator('[data-bloom-list-identity]').click();
    await page.waitForTimeout(250);
    assert.equal(await check(0).getAttribute('aria-checked'), 'true');
    assert.equal((await navigation()).length, 0);
    assert.equal(await page.getByRole('menu').count(), 0);
    await checkToolbar();
    await checkTopToolbar('Pepe');
    if (!touch) {
      await verifyPinHover();
      for (const id of ['product-team', 5, 1, 'person-alex']) await verifyAvatarHover(id);
    }
    await row(1).getByRole('button', { name: /Mira/ }).first().click();
    assert.equal(await check(0).getAttribute('aria-checked'), 'true');
    assert.equal(await check(1).getAttribute('aria-checked'), 'true');
    await checkTopToolbar('2 selected');
    const chat = row('chat-travel');
    await chat.getByRole('checkbox').click();
    assert.equal(await chat.getByRole('checkbox').getAttribute('aria-checked'), 'true');
    await checkTopToolbar('3 selected');
    await pins.nth(1).click();
    assert.equal(await check(1).getAttribute('aria-checked'), 'false');
    assert.equal(await check(0).getAttribute('aria-checked'), 'true');
    assert.equal(await chat.getByRole('checkbox').getAttribute('aria-checked'), 'true');
    await chat.getByRole('checkbox').click();
    assert.deepEqual(await navigation(), []);
    await page.screenshot({
      path: `${output}/${touch ? 'touch-dark' : 'desktop-light'}-selected.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Options for Pepe', exact: true }).click();
    if (!touch) {
      await page.keyboard.press('Escape');
      assert.equal(await check(0).getAttribute('aria-checked'), 'true');
      await button('Options for Pepe').click();
    }
    await page.getByText('Edit', { exact: true }).last().click();
    await page.waitForTimeout(300);
    assert.equal((await events()).filter((e) => e === 'edit:fixture-0').length, touch ? 1 : 2);
    assert.equal(await check(0).getAttribute('aria-checked'), 'true');
    await button('Cancel').click();
    await checkTopToolbar('Gemies');
    await row(1).locator('[data-bloom-list-identity]').click();
    assert.equal(await check(1).getAttribute('aria-checked'), 'true');
    assert.equal((await navigation()).length, 0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await row(1).click({ position: { x: 120, y: 25 } });
    assert.deepEqual(await navigation(), ['navigate:fixture-1']);
    if (touch)
      await page.getByRole('button', { name: 'Open navigation', exact: true }).last().click();
    await page.getByRole('button', { name: 'Research', exact: true }).click();
    await page.locator('[data-testid="sidebar-tree-item-group"]:visible').waitFor();
    for (const [key, label, command, event, expanded] of [
      ['folder:research', 'Research', 'Rename folder', 'rename:research', 'true'],
      ['project:launch', 'Launch', 'Edit Project', 'edit:launch', 'false'],
    ]) {
      const target = page.locator(`[data-testid="sidebar-tree-item-${key}"]:visible`).last();
      const disclosure = page
        .locator(`[data-testid="sidebar-tree-disclosure-${key}"]:visible`)
        .last();
      assert.equal(await disclosure.getAttribute('aria-expanded'), expanded);
      if (touch) await longPress(target);
      else {
        await target.click({ button: 'right' });
        await page.getByRole('menuitem', { name: command, exact: true }).click();
        await page.getByRole('menu').waitFor({ state: 'hidden' });
        assert.equal((await events()).filter((e) => e === event).length, 1);
        await target.locator('[data-bloom-list-identity]').click();
      }
      assert.equal(await target.getByRole('checkbox').getAttribute('aria-checked'), 'true');
      assert.equal(await disclosure.getAttribute('aria-expanded'), expanded);
      assert.equal(await page.getByRole('menu').count(), 0);
      assert.deepEqual(await navigation(), ['navigate:fixture-1']);
      await page.getByRole('button', { name: `Options for ${label}`, exact: true }).click();
      await page.getByRole('menuitem', { name: command, exact: true }).click();
      await page.getByRole('menu').waitFor({ state: 'hidden' });
      assert.equal((await events()).filter((e) => e === event).length, touch ? 1 : 2);
      assert.equal(await target.getByRole('checkbox').getAttribute('aria-checked'), 'true');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await disclosure.click();
      assert.notEqual(await disclosure.getAttribute('aria-expanded'), expanded);
      await disclosure.click();
      assert.equal(await disclosure.getAttribute('aria-expanded'), expanded);
      assert.deepEqual(await navigation(), ['navigate:fixture-1']);
    }
    const groupRow = page.locator('[data-testid="sidebar-tree-item-group"]:visible').last();
    if (touch) {
      await groupRow.click({ trial: true });
      const rect = await groupRow.boundingBox();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: rect.x + 100, y: rect.y + rect.height / 2 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else await groupRow.click({ position: { x: 100, y: 25 } });
    assert.deepEqual(await navigation(), ['navigate:fixture-1', 'navigate:group']);
    if (touch)
      await page.getByRole('button', { name: 'Open navigation', exact: true }).last().click();
    const chatRow = (key) =>
      page.locator(`[data-testid="sidebar-tree-item-fixture-chat-${key}"]:visible`).last();
    const travel = chatRow('travel');
    const recipes = chatRow('recipes');
    const pinned = chatRow('pinned');
    await travel.waitFor();
    // The drawer scales in on touch. Wait for stationary rows before comparing their edges.
    await travel.click({ trial: true });
    const [first, second] = await Promise.all([travel.boundingBox(), recipes.boundingBox()]);
    const height = (item) => item.evaluate((el) => el.offsetHeight);
    const chatHeight = await height(travel);
    const contactHeight = await height(row(0));
    assert.equal(await travel.getByRole('checkbox').count(), 0);
    assert.equal(chatHeight, 30);
    assert.equal(await height(pinned), chatHeight);
    assert.ok(chatHeight < contactHeight, JSON.stringify({ chatHeight, contactHeight }));
    assert.ok(second.y - first.y - first.height <= 3, JSON.stringify({ first, second }));
    if (touch) await longPress(travel);
    else {
      await travel.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Select chat', exact: true }).click();
    }
    assert.equal(await travel.getByRole('checkbox').getAttribute('aria-checked'), 'true');
    assert.equal(await height(travel), chatHeight);
    assert.equal(await pins.count(), 4);
    assert.equal(await height(recipes), chatHeight);
    assert.equal(await height(pinned), chatHeight);
    const firstCheck = await travel.getByRole('checkbox').boundingBox();
    const pinnedCheck = await pinned.getByRole('checkbox').boundingBox();
    assert.equal(firstCheck.x, pinnedCheck.x);
    const firstSelectedRow = await travel.boundingBox();
    assert.ok(
      Math.abs(
        firstCheck.y + firstCheck.height / 2 - firstSelectedRow.y - firstSelectedRow.height / 2,
      ) < 1,
    );
    assert.deepEqual(await navigation(), ['navigate:fixture-1', 'navigate:group']);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await travel.getByRole('checkbox').count(), 0);
    assert.equal(await height(travel), chatHeight);
    const team = row('product-team');
    assert.equal(await team.locator('[data-bloom-vector-avatar]').count(), 3);
    const paperclip = row(5);
    if (!touch) {
      await paperclip.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Pin Gemie', exact: true }).click();
    }
    if (touch) await longPress(team);
    else await team.locator('[data-bloom-list-identity]').click();
    await checkTopToolbar('Producto y diseño', null);
    await paperclip.getByRole('checkbox').click();
    await checkTopToolbar('2 selected', null);
    const controls = [team, paperclip].map((item) => [
      item.getByRole('checkbox'),
      'aria-checked',
      36,
    ]);
    if (!touch)
      controls.push([
        page.getByTestId('pinned-gemie-fixture-5').filter({ visible: true }),
        'aria-pressed',
        48,
      ]);
    for (const [control, checked, size] of controls) {
      assert.equal(await control.getAttribute(checked), 'true');
      const centered = await control.evaluate((el, size) => {
        const circle = [...el.querySelectorAll('div')]
          .find((child) => {
            const rect = child.getBoundingClientRect();
            const style = getComputedStyle(child);
            return (
              rect.width === size &&
              rect.height === size &&
              style.borderTopLeftRadius === `${size / 2}px` &&
              style.backgroundColor !== 'rgba(0, 0, 0, 0)'
            );
          })
          ?.getBoundingClientRect();
        const glyph = el.querySelector('svg')?.getBoundingClientRect();
        return (
          circle &&
          glyph &&
          Math.abs(circle.x + circle.width / 2 - glyph.x - glyph.width / 2) < 1 &&
          Math.abs(circle.y + circle.height / 2 - glyph.y - glyph.height / 2) < 1
        );
      }, size);
      assert.ok(centered, 'A selected group or paperclip has a full circle with a centered check');
    }
    await button('Cancel').click();
    if (!touch) {
      await paperclip.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Unpin Gemie', exact: true }).click();
    }
    await team
      .getByRole('button', { name: /Producto y diseño/ })
      .first()
      .click();
    await conversation
      .getByText('He probado el flujo en móvil. Ya podemos enseñarlo.', { exact: true })
      .waitFor();
    await conversation
      .getByTestId('demo-conversation-top-toolbar')
      .getByText('Producto y diseño', { exact: true })
      .waitFor();
    for (const member of ['Pepe', 'Mira', 'Luna']) {
      assert.ok((await conversation.getByText(member, { exact: true }).count()) > 0);
    }
    await checkIdentityTopToolbar('group');
    if (touch) {
      for (const text of [
        'Caben en una línea y se pueden recorrer con el teclado.',
        'He probado el flujo en móvil. Ya podemos enseñarlo.',
        '¿Cómo va la revisión del nuevo chat?',
      ]) {
        await verifyBubbleFitsText(conversation.getByText(text, { exact: true }));
      }
    }
    await conversation.getByRole('button', { name: /2 messages with Mira/i }).click();
    const transcript = page.getByTestId('demo-gemie-transcript');
    await transcript
      .getByText('¿Podemos recorrer las sugerencias sin salir del compositor?', { exact: true })
      .waitFor();
    assert.equal(await transcript.getByText('Luna', { exact: true }).count(), 0);
    await transcript.getByRole('button', { name: 'Back', exact: true }).click();
    assert.ok(
      await conversation
        .getByText('He probado el flujo en móvil. Ya podemos enseñarlo.', { exact: true })
        .isVisible(),
    );
    await page.waitForTimeout(600);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await mountedTopToolbar.dispose();
    await page.screenshot({
      path: `${output}/${touch ? 'touch-dark' : 'desktop-light'}-final.png`,
      fullPage: true,
    });

    // The destructive path operates only on this page's fixture records.
    if (touch) await button('Open navigation').click();
    const beginSelection = async (target) => {
      if (touch) await longPress(target);
      else await target.locator('[data-bloom-list-identity]').click();
    };
    const selectionOptions = topToolbar.getByRole('button', {
      name: 'Selection options',
      exact: true,
    });
    const deletionEvents = async () =>
      (await events()).filter((event) => event.startsWith('delete:'));
    const navigationBeforeDelete = await navigation();
    const chatOrder = () =>
      page
        .locator('[data-bloom-list-row][data-testid^="sidebar-tree-item-fixture-chat-"]:visible')
        .evaluateAll((rows) =>
          rows.map((item) => item.dataset.testid.replace('sidebar-tree-item-fixture-chat-', '')),
        );
    const selectHistoryPair = async () => {
      if (touch) await longPress(travel);
      else {
        await travel.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Select chat', exact: true }).click();
      }
      await recipes.getByRole('checkbox').click();
      await checkTopToolbar('2 selected', null);
    };
    assert.deepEqual(await chatOrder(), ['pinned', 'travel', 'recipes']);
    for (const [action, order] of [
      ['Pin chats', ['travel', 'recipes', 'pinned']],
      ['Unpin chats', ['pinned', 'travel', 'recipes']],
    ]) {
      await selectHistoryPair();
      await selectionOptions.click();
      await page.getByRole('menuitem', { name: action, exact: true }).click();
      await topToolbar.getByText('Gemies', { exact: true }).waitFor();
      assert.deepEqual(await chatOrder(), order);
    }
    assert.deepEqual((await events()).filter((event) => event.startsWith('pin-chat:')).sort(), [
      'pin-chat:fixture-chat-recipes:false',
      'pin-chat:fixture-chat-recipes:true',
      'pin-chat:fixture-chat-travel:false',
      'pin-chat:fixture-chat-travel:true',
    ]);
    assert.deepEqual(await navigation(), navigationBeforeDelete);

    const alex = row('person-alex');
    const luna = row(2);
    const lunaPin = page.getByTestId('pinned-gemie-fixture-2').filter({ visible: true });
    const openDeleteConfirm = async (option, title) => {
      await selectionOptions.click();
      assert.equal(await page.getByRole('menuitem', { name: /^(?:Unpin|Pin) chats$/ }).count(), 0);
      await page.getByRole('menuitem', { name: option, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await dialog.waitFor();
      return dialog;
    };

    await beginSelection(luna);
    await travel.getByRole('checkbox').click();
    const mixedDialog = await openDeleteConfirm('Delete selection', 'Delete 2 items?');
    for (const label of ['Luna', 'Travel plans']) {
      assert.ok((await mixedDialog.innerText()).includes(label));
    }
    await mixedDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await mixedDialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await deletionEvents(), []);
    assert.equal(await luna.getByRole('checkbox').getAttribute('aria-checked'), 'true');
    assert.equal(await travel.getByRole('checkbox').getAttribute('aria-checked'), 'true');
    assert.equal(await lunaPin.count(), 1);

    await openDeleteConfirm('Delete selection', 'Delete 2 items?');
    await mixedDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await mixedDialog.waitFor({ state: 'hidden' });
    await Promise.all([luna, travel, lunaPin].map((item) => item.waitFor({ state: 'hidden' })));
    for (const item of [paperclip, alex, recipes, pinned, team]) assert.ok(await item.isVisible());
    assert.deepEqual((await deletionEvents()).sort(), [
      'delete:fixture-2',
      'delete:fixture-chat-travel',
    ]);
    await checkTopToolbar('Gemies', null);

    await beginSelection(paperclip);
    await alex.getByRole('checkbox').click();
    await selectionOptions.click();
    const selectionMenu = page.getByRole('menu').filter({ visible: true });
    assert.equal(await selectionMenu.getByRole('menuitem', { name: /^Delete\b/ }).count(), 0);
    await selectionMenu.getByRole('menuitem', { name: 'Clear selection', exact: true }).click();
    await checkTopToolbar('Gemies', null);
    assert.ok(await paperclip.isVisible());
    assert.ok(await alex.isVisible());

    await beginSelection(paperclip);
    await recipes.getByRole('checkbox').click();
    const partialDialog = await openDeleteConfirm('Delete 1 item', 'Delete 1 item?');
    const partialDescription = await partialDialog.innerText();
    assert.ok(partialDescription.includes('Recipe ideas'));
    assert.ok(!partialDescription.includes('Kai'));
    await partialDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await partialDialog.waitFor({ state: 'hidden' });
    await recipes.waitFor({ state: 'hidden' });
    for (const item of [paperclip, alex, pinned, team]) assert.ok(await item.isVisible());
    assert.deepEqual((await deletionEvents()).sort(), [
      'delete:fixture-2',
      'delete:fixture-chat-recipes',
      'delete:fixture-chat-travel',
    ]);
    assert.deepEqual(await navigation(), navigationBeforeDelete);

    await verifyConversationCarousel(context, server.origin, { touch, direct: !touch });
    await verifyComposerSuggestions(context, server.origin, touch);
    await verifyRichMessages(context, server.origin);
    if (touch) {
      await verifyReducedMotionCreation(context, server.origin);
    } else {
      await verifyContextPanelFrame(context, server.origin);
      await verifyDemoPlayback(context, server.origin);
    }
    assert.deepEqual(errors, []);
    results.push({
      platform: touch ? 'Chromium touch 390 dark' : 'Chromium desktop 1440 light',
      capabilities,
      checks: [
        'Gemie calls can be cancelled before pickup, redialled, minimized, restored, muted and ended',
        'a draft survives a cancelled or answered Gemie call',
        'the outgoing tone plays until pickup or cancellation',
        ...(!touch ? ['Alia starts the inline voice session in silence'] : []),
        'idle no ellipsis',
        'idle avatar visible',
        'solid, borderless avatar hover before and during selection',
        'right click menu when pointer',
        'long press selection when touch',
        'release without navigation',
        'avatar selection',
        'multi-select across pinned tiles, chat and Gemie rows without navigation',
        'one stationary Bloom topToolbar shows brand, selected name, count and brand on cancel',
        'direct and group chats preserve their panel frame and navigation alignment',
        'three toolbar controls stay aligned, with the search icon centered',
        'pinned Gemies share the other section heading style and keep their portrait on hover',
        'bulk deletion cancels cleanly and removes only the selected demo Gemie and chat on confirmation',
        'bulk pin and unpin move exactly the chosen history rows without navigating',
        'protected selections expose no delete command or limit it to the authorized items',
        ...(touch
          ? [
              'mobile creation sheets accept taps with reduced motion and a six-Gemie title fits at 320pt',
            ]
          : [
              'opening and closing the workspace preserves the frame around both panels',
              'Gemie playback accepts a follow-up during streaming and Alia can stop her response',
            ]),
        'a group in Your Gemies opens a three-speaker thread with a two-person exchange',
        'a selected group and a selected paperclip both show a full-circle check',
        'selected topToolbar menu callback once',
        'clear selection',
        'row navigation once',
        'folder disclosure and grouped avatars',
        'folder/project context commands, selection and disclosure remain independent',
        'following touch opens the group exactly once',
        'compact chat rows without resting checkboxes, independent of contacts',
        'selecting a chat and cancelling without navigating or resizing rows',
        'no horizontal overflow',
        'no page errors',
      ],
      events: await events(),
    });
    await context.close();
  }
  await writeFile(join(output, 'result.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  console.log(`Sidebar evidence: ${output}`);
} catch (error) {
  const page = browser.contexts().at(-1)?.pages().at(-1);
  if (page) {
    await page.screenshot({ path: join(output, 'failure.png'), fullPage: true });
    await writeFile(join(output, 'failure.html'), await page.content());
  }
  console.error(`Sidebar failure evidence: ${output}`);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
