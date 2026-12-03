import assert from 'node:assert/strict';

export async function verifyComposerEmojiPicker(conversation) {
  const page = conversation.page();
  const bar = conversation.locator('[data-bloom-chat-composer-bar]');
  const draft = bar.getByRole('textbox');
  const trigger = bar.getByTestId('gemie-composer-emoji');
  const picker = page.getByTestId('gemie-composer-emoji-picker');
  await draft.fill('uno dos');
  await draft.evaluate((node) => node.setSelectionRange(4, 4));
  await draft.press('ArrowLeft');
  assert.equal(await draft.evaluate((node) => node.selectionStart), 3);
  await trigger.click();
  const search = picker.getByRole('textbox');
  await search.fill('corazon');
  const red = picker.getByTestId('gemie-composer-emoji-picker-emoji-❤️');
  await red.click();
  assert.equal(await draft.inputValue(), 'uno❤️ dos');
  assert.equal(await search.inputValue(), 'corazon');
  await search.fill('corazón');
  const blue = picker.getByTestId('gemie-composer-emoji-picker-emoji-💙');
  await blue.focus();
  await blue.press('Enter');
  assert.equal(await draft.inputValue(), 'uno❤️💙 dos');
  assert.equal(await search.inputValue(), 'corazón');
  assert.ok(await picker.evaluate((node) => node.contains(document.activeElement)));

  await search.fill('');
  const categories = picker.getByTestId('gemie-composer-emoji-picker-categories');
  const chrome = await picker.getByTestId('text-field-paint').evaluate((node) => ({
    radius: parseFloat(getComputedStyle(node).borderTopLeftRadius),
    height: node.getBoundingClientRect().height,
  }));
  assert.ok(chrome.height > 0 && chrome.radius >= chrome.height / 2);
  const strip = categories.locator('[data-bloom-tabs-strip]');
  const overflows = await strip.evaluate((node) => node.scrollWidth > node.clientWidth + 2);
  if (overflows) {
    assert.match(
      await categories.evaluate((node) => getComputedStyle(node.parentElement).maskImage),
      /linear-gradient.*calc/,
    );
    await strip.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
    });
    await page.waitForFunction(() => {
      const tabs = document.querySelector('[data-testid="gemie-composer-emoji-picker-categories"]');
      const mask = getComputedStyle(tabs.parentElement).maskImage;
      return mask.includes('linear-gradient') && !mask.includes('calc(');
    });
  }
  assert.equal(await picker.locator('[data-testid$="-fade-end"]').count(), 0);
  await search.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  const caret = 'uno❤️💙'.length;
  assert.deepEqual(await draft.evaluate((node) => [node.selectionStart, node.selectionEnd]), [
    caret,
    caret,
  ]);
  await trigger.click();
  await picker.waitFor();
  await page.mouse.click(3, 3);
  await picker.waitFor({ state: 'hidden' });
  await draft.fill('');
}
