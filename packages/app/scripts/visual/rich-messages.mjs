import assert from 'node:assert/strict';

const automaticCards = ['poll', 'location', 'contact'];

// Observe the outgoing native-link handoff without opening Maps or an email application.
function observeDestinations() {
  window.openedChatCards = [];
  window.open = (url) => {
    window.openedChatCards.push(String(url));
    return null;
  };
}

async function automaticConversation(page, origin, query, expectedAuthors) {
  await page.addInitScript(observeDestinations);
  await page.goto(origin + '/__fixtures/sidebar?' + query);
  const chat = page.getByTestId('demo-gemie-conversation');
  await chat.getByText('¿Qué queda por comprobar en la demo?', { exact: true }).waitFor();
  for (const kind of automaticCards)
    assert.equal(
      await chat.getByTestId('gemie-' + kind).count(),
      0,
      'The ' + kind + ' must arrive in the stream',
    );

  const events = [];
  for (const [index, kind] of automaticCards.entries()) {
    const card = chat.getByTestId('gemie-' + kind);
    await card.waitFor({ timeout: 24000 });
    for (const later of automaticCards.slice(index + 1)) {
      assert.equal(
        await chat.getByTestId('gemie-' + later).count(),
        0,
        'A later card arrived in the same step',
      );
    }
    // An immediately repeated sender shares the visible identity of the preceding message.
    // Read that exact header from the timeline, even in a direct chat where adjacent bubbles group.
    const report = await card.evaluate((element) => {
      const container = element.closest('[data-testid="demo-gemie-conversation"]');
      const identity = [...container.querySelectorAll('[data-bloom-agent-reply-identity]')]
        .filter((item) => item.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
        .at(-1);
      return {
        identity: identity?.getAttribute('aria-label') ?? null,
        time: performance.now(),
        outgoing: !!element.closest('[data-bloom-message-bubble="outgoing"]'),
        cardRight: element.getBoundingClientRect().right,
        outgoingRight: container
          .querySelector('[data-bloom-message-bubble="outgoing"]')
          ?.getBoundingClientRect().right,
      };
    });
    assert.ok(
      !report.outgoing && report.cardRight < report.outgoingRight - 2,
      JSON.stringify({ kind, ...report }),
    );
    const expected = expectedAuthors[index];
    assert.ok(report.identity?.includes(expected), JSON.stringify({ kind, ...report, expected }));
    if (events.length)
      assert.ok(report.time - events.at(-1).time >= 300, 'Card arrivals need distinct time steps');
    events.push(report);
  }
  const closing = chat.getByText('Para abrir la demo: https://gemies.ai', { exact: true });
  await closing.waitFor({ timeout: 24000 });
  const authors = await chat
    .locator('[data-bloom-agent-reply-identity]')
    .evaluateAll((identities) => identities.map((identity) => identity.getAttribute('aria-label')));
  assert.ok(authors.length > 0);
  assert.ok(
    authors.every((label) => expectedAuthors.some((author) => label?.includes(author))),
    JSON.stringify({ query, authors }),
  );

  assert.equal(await chat.getByTestId('gemie-poll').count(), 1);
  assert.deepEqual(await page.evaluate(() => window.openedChatCards), []);
  await chat.getByTestId('gemie-location-map').click();
  await chat.getByTestId('gemie-contact-add').click();
  const destinations = await page.evaluate(() =>
    window.openedChatCards.map((value) => decodeURIComponent(value)),
  );
  assert.deepEqual(destinations, [
    'https://www.google.com/maps/search/?api=1&query=41.387, 2.17',
    'mailto:diseno@example.org',
  ]);
  return chat;
}

export async function verifyRichMessages(context, origin) {
  const [page, direct] = await Promise.all([context.newPage(), context.newPage()]);
  try {
    const [chat, directChat] = await Promise.all([
      automaticConversation(page, origin, 'item=fixture-product-team', ['Mira', 'Luna', 'Pepe']),
      automaticConversation(direct, origin, 'chat=pepe', ['Pepe', 'Pepe', 'Pepe']),
    ]);
    const composer = chat.locator('[data-bloom-chat-composer-bar]');
    const draft = composer.getByRole('textbox');
    const add = composer.getByRole('button', { name: 'Add attachment', exact: true });
    const form = page.getByTestId('gemie-rich-message-form');
    const send = form.getByRole('button', { name: 'Send message', exact: true });
    const field = (name) => form.getByRole('textbox', { name, exact: true });
    const open = async (name) => {
      await add.click();
      await page.getByRole('menuitem', { name, exact: true }).click();
      await form.waitFor();
      assert.ok(await send.isDisabled());
    };
    const poll = chat
      .getByTestId('gemie-poll')
      .filter({ hasText: '¿Cuándo nos va bien probar la app juntos?' });
    await poll.getByTestId('gemie-poll-option-morning').click();
    await poll.getByText('4 votes', { exact: true }).waitFor();
    await poll.getByTestId('gemie-poll-action').click();
    await poll.getByText('3 votes', { exact: true }).waitFor();
    assert.equal(
      await poll.getByTestId('gemie-poll-option-morning').getAttribute('aria-checked'),
      'false',
    );

    await draft.fill('Keep this draft');
    await open('Poll');
    await field('Question').fill('Which day?');
    await field('Option 1').fill('Tuesday');
    await field('Option 2').fill('Friday');
    await send.click();
    await form.waitFor({ state: 'detached' });
    const sentPoll = chat.getByTestId('gemie-poll').filter({ hasText: 'Which day?' });
    await sentPoll.getByRole('radio', { name: 'Friday', exact: true }).click();
    await sentPoll.getByText('1 vote', { exact: true }).waitFor();

    await open('Contact');
    await field('Name').fill('Demo contact');
    await field('Email').fill('demo@example.org');
    await send.click();
    await form.waitFor({ state: 'detached' });
    const contact = chat.getByTestId('gemie-contact').filter({ hasText: 'demo@example.org' });
    await contact.waitFor();
    await open('Location');
    await field('Latitude').fill('94');
    await field('Longitude').fill('2.17');
    assert.ok(await send.isDisabled());
    await field('Latitude').fill('41,39');
    await field('Place name (optional)').fill('Meeting point');
    await send.click();
    await form.waitFor({ state: 'detached' });
    const place = chat.getByTestId('gemie-location').filter({ hasText: 'Meeting point' });
    await place.waitFor();
    assert.equal(await draft.inputValue(), 'Keep this draft');

    for (const card of [sentPoll, contact, place]) {
      const bubble = card.locator('xpath=ancestor::*[@data-bloom-message-bubble][1]');
      const [box, container] = await Promise.all([card.boundingBox(), bubble.boundingBox()]);
      assert.ok(box && container);
      assert.ok(box.x >= container.x - 1 && box.x + box.width <= container.x + container.width + 1);
    }

    // A separate page exercises the cold module. Activate the menu and its first
    // shared card with the keyboard alone, then dismiss the form the same way.
    if (direct.viewportSize().width >= 1024) {
      const directAdd = directChat.getByRole('button', { name: 'Add attachment', exact: true });
      await directAdd.focus();
      await direct.keyboard.press('ArrowDown');
      const items = direct.getByRole('menuitem');
      const first = items.first();
      await first.waitFor();
      await direct.waitForFunction(
        () => document.activeElement?.getAttribute('role') === 'menuitem',
      );
      const pollItem = direct.getByRole('menuitem', { name: 'Poll', exact: true });
      const isPollFocused = () => pollItem.evaluate((item) => item === document.activeElement);
      const numberOfItems = await items.count();
      for (let index = 0; index < numberOfItems && !(await isPollFocused()); index++) {
        await direct.keyboard.press('ArrowDown');
      }
      assert.ok(await isPollFocused(), 'The poll command must be reachable from the keyboard');
      await direct.keyboard.press('Enter');
      const directForm = direct.getByTestId('gemie-rich-message-form');
      await directForm.getByRole('textbox', { name: 'Question', exact: true }).waitFor();
      await direct.keyboard.press('Escape');
      await directForm.waitFor({ state: 'detached' });
    }
  } finally {
    await Promise.all([page.close(), direct.close()]);
  }
}
