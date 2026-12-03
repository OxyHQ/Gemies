import assert from 'node:assert/strict';

const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 2, `${label}: ${actual}px vs ${expected}px`);

async function bubbleEdges(text) {
  return text.evaluate((element) => {
    for (let parent = element; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (parseFloat(style.borderTopLeftRadius) > 0 && parseFloat(style.paddingLeft) > 0) {
        const rect = parent.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      }
    }
    throw new Error('Could not locate the message bubble');
  });
}

async function measure(track) {
  return track.evaluate((element) => {
    const box = (node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const panel = element.closest(
      '[data-testid="ai-chat-shell-panels-conversation-surface-bounds"]',
    );
    if (!panel) throw new Error('Missing conversation panel');
    const cards = Array.from(
      element.querySelectorAll('[data-testid^="demo-artwork-card-"]'),
    ).filter((card) => /^demo-artwork-card-\d+$/.test(card.dataset.testid));
    const rail = box(element);
    return {
      panel: box(panel),
      rail,
      cards: cards.map(box),
      offset: element.scrollLeft,
      max: element.scrollWidth - element.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    };
  });
}

async function moveTrack(track, end) {
  await track.evaluate(async (node, targetEnd) => {
    // Wait for a real swipe/keyboard animation to settle before requesting a different
    // destination. RNW overrides the DOM instance method with its own { x, y } API.
    const idle = async () => {
      let previous = node.scrollLeft;
      let quietSince = performance.now();
      const deadline = quietSince + 2400;
      while (performance.now() - quietSince < 160 && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        if (Math.abs(node.scrollLeft - previous) > 0.1) {
          previous = node.scrollLeft;
          quietSince = performance.now();
        }
      }
    };
    await idle();
    const offset = targetEnd ? node.scrollWidth - node.clientWidth : 0;
    Element.prototype.scrollTo.call(node, { left: offset, behavior: 'instant' });
    await idle();
    if (Math.abs(node.scrollLeft - offset) > 2) {
      throw new Error(`Carousel stopped at ${node.scrollLeft} instead of ${offset}`);
    }
  }, end);
}

async function verifyArrow(rail, track, position, end) {
  const overlay = rail.getByTestId('demo-conversation-carousel-overlay-arrows');
  const active = overlay.getByRole('button', {
    name: end ? 'Previous slide' : 'Next slide',
    exact: true,
  });
  const unavailable = overlay.getByRole('button', {
    name: end ? 'Next slide' : 'Previous slide',
    exact: true,
  });
  await track.hover();
  await active.waitFor();
  assert.equal(
    await unavailable.count(),
    0,
    'The arrow past the boundary is hidden from accessibility',
  );
  const hidden = overlay.locator('[data-bloom-carousel-arrow="hidden"]');
  assert.equal(await hidden.count(), 1);
  assert.equal(await hidden.getAttribute('aria-hidden'), 'true');
  assert.equal(await hidden.evaluate((node) => getComputedStyle(node).pointerEvents), 'none');
  // Hover or focus may scroll the transcript. Read the control and track in the
  // same browser frame so a vertical offset cannot masquerade as misalignment.
  const { center, trackCenter, edgeGap } = await active.evaluate((button, atEnd) => {
    const viewport = button
      .closest('[data-bloom-carousel]')
      .querySelector('[data-bloom-carousel-track]')
      .getBoundingClientRect();
    const panel = button
      .closest('[data-testid="ai-chat-shell-panels-conversation-surface-bounds"]')
      .getBoundingClientRect();
    const arrow = button.getBoundingClientRect();
    return {
      center: (arrow.top + arrow.bottom) / 2,
      trackCenter: (viewport.top + viewport.bottom) / 2,
      edgeGap: atEnd ? arrow.left - panel.left : panel.right - arrow.right,
    };
  }, end);
  near(center, trackCenter, 'Arrow is centered on the track');
  assert.ok(
    edgeGap >= 0 && edgeGap <= 16,
    `Control sits inside the panel's physical edge: ${edgeGap}px`,
  );
  await active.click();
  await track.page().waitForFunction(
    ({ x, direction }) => {
      const node = document.querySelector(
        '[data-testid="demo-conversation-carousel"] [data-bloom-carousel-track]',
      );
      return node && (node.scrollLeft - x) * direction > 2;
    },
    { x: position.offset, direction: end ? -1 : 1 },
  );
  return edgeGap;
}

async function swipe(page, track) {
  const bounds = await track.boundingBox();
  assert.ok(bounds);
  const y = bounds.y + bounds.height / 2;
  const from = bounds.x + bounds.width * 0.8;
  const to = bounds.x + bounds.width * 0.25;
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from, y }],
    });
    for (let step = 1; step <= 9; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from + ((to - from) * step) / 9, y }],
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await session.detach();
  }
}

/** A real fixture page, with the same carousel, panel, gallery and message selection as Gemies. */
export async function verifyConversationCarousel(context, origin, { touch, direct = false }) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(
      `${origin}/__fixtures/sidebar?${direct ? 'chat=pepe' : 'item=fixture-product-team'}`,
    );
    const chat = page.getByTestId('demo-gemie-conversation');
    const rail = chat.getByTestId('demo-conversation-carousel');
    const track = rail.locator('[data-bloom-carousel-track]');
    const cover = chat.getByTestId('demo-conversation-image-frame');
    const message = chat.getByText(direct ? 'Ya puedes probarlo.' : 'Os paso la última versión.', {
      exact: true,
    });
    const question = chat.getByText(
      direct ? /^¿Puedes revisar con .* sin conexión\?$/ : '¿Cómo va la revisión del nuevo chat?',
      { exact: true },
    );
    await track.waitFor();
    const carouselName = 'Gemies artwork';
    assert.equal(await chat.getByRole('group', { name: carouselName, exact: true }).count(), 1);
    assert.equal(
      await rail.getByText(carouselName, { exact: true }).count(),
      0,
      'The carousel has an accessible name without a separate title above the pictures',
    );
    if (touch)
      assert.equal(await rail.getByTestId('demo-conversation-carousel-overlay-arrows').count(), 0);

    await page.evaluate(() => document.fonts.ready);
    await track.scrollIntoViewIfNeeded();
    const initialSize = page.viewportSize();
    const widths = [
      initialSize.width,
      touch ? (initialSize.width === 320 ? 390 : 320) : initialSize.width - 180,
    ];
    const results = [];
    for (const width of widths) {
      await page.setViewportSize({ width, height: initialSize.height });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await track.scrollIntoViewIfNeeded();
      await moveTrack(track, false);
      const frame = await cover.boundingBox();
      assert.ok(frame);
      const start = await bubbleEdges(message);
      const first = await measure(track);
      assert.ok(
        first.max > 8 && first.cards.length > 2,
        'Several cards can scroll in this viewport',
      );
      near(first.rail.left, first.panel.left, 'The track reaches the physical left panel edge');
      near(first.rail.right, first.panel.right, 'The track reaches the physical right panel edge');
      near(first.cards[0].left, start.left, 'The first card starts at the neighboring reply');
      near(frame.x, start.left, 'The picture starts at the neighboring reply');
      assert.ok(first.pageWidth <= first.viewport, 'The page is not horizontally scrollable');

      const rightArrowGap = touch ? undefined : await verifyArrow(rail, track, first, false);
      if (!touch) await moveTrack(track, false);

      // Observe paint during an actual track animation. Either edge can land on an inter-card
      // gap at any one offset: both must hit card pixels in the course of the same scroll.
      const painted = await track.evaluate(async (node) => {
        const panel = node.getBoundingClientRect();
        const cards = [...node.querySelectorAll('[data-testid^="demo-artwork-card-"]')].filter(
          (card) => /^demo-artwork-card-\d+$/.test(card.dataset.testid),
        );
        const target = (node.scrollWidth - node.clientWidth) * 0.74;
        Element.prototype.scrollTo.call(node, { left: target, behavior: 'smooth' });
        const stop = performance.now() + 1100;
        let left = false,
          right = false;
        while (performance.now() < stop && !(left && right)) {
          await new Promise(requestAnimationFrame);
          if (node.scrollLeft <= 2 || node.scrollLeft >= node.scrollWidth - node.clientWidth - 2)
            continue;
          const rect = cards[0].getBoundingClientRect();
          const center = (rect.top + rect.bottom) / 2;
          const edgeHitsCard = (x) => {
            let y = center;
            const button = document.elementFromPoint(x, y)?.closest('[data-bloom-carousel-arrow]');
            if (button) {
              // The control owns the center pixel when it overlaps a card. Sample the closest
              // card pixel above or below that actual control, at the same physical edge.
              const control = button.getBoundingClientRect();
              const candidates = [control.bottom + 2, control.top - 2].filter(
                (point) => point < rect.bottom - 4 && point > rect.top + 4,
              );
              if (!candidates.length) return false;
              y = candidates.reduce((a, b) =>
                Math.abs(a - center) < Math.abs(b - center) ? a : b,
              );
            }
            return cards.some((card) => card.contains(document.elementFromPoint(x, y)));
          };
          left ||= edgeHitsCard(panel.left + 2);
          right ||= edgeHitsCard(panel.right - 2);
        }
        return { left, right };
      });
      assert.deepEqual(
        painted,
        { left: true, right: true },
        'Cards are painted and hit-testable at both physical edges during the scroll',
      );
      await moveTrack(track, true);
      const last = await measure(track);
      const end = await bubbleEdges(question);
      near(
        last.cards.at(-1).right,
        end.right,
        'The final card rests at the right edge of the chat column',
      );
      assert.ok(last.pageWidth <= last.viewport);
      if (!touch) {
        const leftArrowGap = await verifyArrow(rail, track, last, true);
        near(leftArrowGap, rightArrowGap, 'Both arrows have the same inset from the panel');
      }
      results.push({
        width,
        panel: [first.panel.left, first.panel.right],
        start: first.cards[0].left,
        end: last.cards.at(-1).right,
        travel: last.offset,
      });
    }

    await moveTrack(track, false);
    if (touch && context.browser().browserType().name() === 'chromium') {
      await swipe(page, track);
    } else {
      await track.focus();
      await track.press('ArrowRight');
    }
    await page.waitForFunction(
      () => document.querySelector('[data-bloom-carousel-track]')?.scrollLeft > 2,
    );
    await moveTrack(track, false);
    const firstCard = rail.getByTestId('demo-artwork-card-0');
    const gallery = page.getByTestId('bloom-media-gallery-pager');
    if (touch) await firstCard.tap();
    else {
      await firstCard.focus();
      await firstCard.press('Enter');
    }
    await gallery.waitFor();
    await page.keyboard.press('Escape');
    await gallery.waitFor({ state: 'hidden' });

    await message.scrollIntoViewIfNeeded();
    if (!touch) await message.hover();
    const actions = message
      .locator('xpath=ancestor::*[.//*[@aria-label="More message actions"]][1]')
      .getByRole('button', { name: 'More message actions', exact: true });
    await actions.click();
    await page.getByRole('menuitem', { name: 'Select message', exact: true }).click();
    const bar = chat.getByTestId('gemie-message-selection');
    await bar.waitFor();
    const selectedMedia = chat.getByTestId(
      `gemie-select-${direct ? 'review-ready' : 'review-latest'}-0`,
    );
    assert.equal(await selectedMedia.getAttribute('aria-checked'), 'true');
    await chat.getByTestId('gemie-select-question-0').click();
    await firstCard.scrollIntoViewIfNeeded();
    const cardBounds = await firstCard.boundingBox();
    assert.ok(cardBounds);
    const x = cardBounds.x + cardBounds.width / 2;
    const y = cardBounds.y + cardBounds.height / 2;
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    assert.equal(
      await selectedMedia.getAttribute('aria-checked'),
      'false',
      'The card toggles its own selected message',
    );
    assert.equal(await gallery.count(), 0);
    assert.equal(
      await chat.getByTestId('gemie-select-question-0').getAttribute('aria-checked'),
      'true',
    );
    await bar.getByRole('button', { name: 'Cancel selection', exact: true }).click();
    await bar.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    return results;
  } finally {
    await page.close();
  }
}
