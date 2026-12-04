import assert from 'node:assert/strict';

/** The compiled list must take over a slow first download without dropping keyboard focus. */
export async function verifyComposerSuggestions(context, origin, touch) {
  const page = await context.newPage();
  const chunk = /ComposerSuggestionsDOM[^/]*\.js$/;
  const download = Promise.withResolvers();
  await page.route(chunk, async (route) => {
    await download.promise;
    await route.continue();
  });
  try {
    await page.goto(`${origin}/__fixtures/composer-suggestions`, { waitUntil: 'domcontentloaded' });
    const draft = page.getByRole('textbox');
    const plan = page.getByRole('button', {
      name: 'Ayúdame a planificar las tareas de esta semana',
      exact: true,
    });
    const response = page.waitForResponse(chunk);
    await plan.focus();
    // Exercise a standalone DOM list too: it must install its own Bloom sheet.
    await page.evaluate(() => {
      document.getElementById('bloom-list')?.remove();
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (sheet) =>
          !Array.from(sheet.cssRules).some((rule) => rule.selectorText === '[data-bloom-list-row]'),
      );
    });
    download.resolve();
    await response;
    assert.ok(await plan.evaluate((node) => node === document.activeElement));

    await draft.focus();
    await page.locator('[role=list] .bl-pressable').first().waitFor();
    assert.equal((await plan.boundingBox()).height, 30);
    if (!touch) {
      await plan.hover();
      await page.waitForFunction(() => {
        const row = document.querySelector('[data-bloom-list-row]:hover');
        return row && getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)';
      });
    }
    await draft.fill('mis');
    const notes = page.getByRole('button', { name: 'Resume mis notas de la reunión', exact: true });
    await notes.waitFor();
    await draft.press('ArrowDown');
    assert.equal(await notes.getAttribute('aria-current'), 'true');
    await draft.press('Escape');
    await notes.waitFor({ state: 'detached' });
    await draft.fill('');
    const template = 'Escribe una respuesta para [nombre]';
    const option = page.getByRole('button', { name: template, exact: true });
    if (touch) await option.tap();
    else await option.click();
    assert.equal(await draft.inputValue(), template);
    await draft.fill('');
    await plan.waitFor();
    await draft.press('ArrowDown');
    await draft.press('Enter');
    await page.getByText('Claro. Empecemos por lo más urgente.', { exact: true }).waitFor();
  } finally {
    download.resolve();
    await page.close();
  }
}
