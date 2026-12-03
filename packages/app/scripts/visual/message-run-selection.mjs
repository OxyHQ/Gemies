import assert from 'node:assert/strict';

/** Measure the painted bubbles and indicators, including the tall first link preview. */
export async function verifyMessageRunSelection(page, chat, { touch }) {
  const outgoing = chat.locator('[data-bloom-message-bubble="outgoing"]');
  const link = outgoing.nth(0);
  const question = outgoing.nth(1);
  const [a, b] = await Promise.all([link.boundingBox(), question.boundingBox()]);
  assert.ok(a && b);
  const gap = b.y - (a.y + a.height);
  assert.ok(Math.abs(gap - 4) <= 1, `Own link and next message have a ${gap}px gap`);

  await question.scrollIntoViewIfNeeded();
  if (!touch) await question.hover();
  await question
    .locator('xpath=ancestor::*[.//*[@aria-label="More message actions"]][1]')
    .getByRole('button', { name: 'More message actions', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Select message', exact: true }).click();
  const questionCheck = chat.getByTestId('gemie-select-question-0');
  const linkCheck = chat.getByTestId('gemie-select-shared-homepage-0');
  assert.equal(await questionCheck.getAttribute('aria-checked'), 'true');
  assert.equal(await linkCheck.getAttribute('aria-checked'), 'false');

  const measureCheck = async (control, surface, incoming) => {
    const glyph = control.locator('[data-bloom-checkbox-ring]');
    const [indicator, bubble] = await Promise.all([
      glyph.boundingBox(),
      surface.evaluate((node) => {
        for (let element = node; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (
            parseFloat(style.borderTopLeftRadius) > 0 &&
            parseFloat(style.paddingInlineStart) > 0
          ) {
            return element.getBoundingClientRect().toJSON();
          }
        }
        throw new Error('The visible message has no surrounding bubble');
      }),
    ]);
    assert.ok(indicator && bubble);
    const space = incoming
      ? bubble.x - (indicator.x + indicator.width)
      : indicator.x - (bubble.x + bubble.width);
    assert.ok(space >= 0 && space <= 12, `Checkmark is ${space}px from its bubble`);
    const center = (box) => box.y + box.height / 2;
    assert.ok(Math.abs(center(indicator) - center(bubble)) <= 2);
  };
  await measureCheck(questionCheck, question, false);
  await measureCheck(linkCheck, link, false);

  const replyCheck = chat.getByTestId('gemie-select-review-ready-0');
  const reply = chat.getByText('Ya puedes probarlo.', { exact: true });
  await measureCheck(replyCheck, reply, true);

  // The indicator is the keyboard control; the body is also a pointer target.
  await link.scrollIntoViewIfNeeded();
  const pos = await link.boundingBox();
  assert.ok(pos);
  const x = pos.x + pos.width / 2;
  const y = pos.y + pos.height / 2;
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  assert.equal(await linkCheck.getAttribute('aria-checked'), 'true');
  await questionCheck.focus();
  await page.keyboard.press('Space');
  assert.equal(await questionCheck.getAttribute('aria-checked'), 'false');
  await page.keyboard.press('Escape');
  await questionCheck.waitFor({ state: 'detached' });
}
