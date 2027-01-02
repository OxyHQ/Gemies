import { expect, vi } from 'vitest';
import { type MessageKey, MESSAGES, type SupportLocale, translate } from '../../src/i18n';

/** A message as the widget shows it; `name` defaults to the localized "Support", the name until the server names a gemie. */
export const say = (locale: SupportLocale, key: MessageKey, name = MESSAGES[locale].defaultName) =>
  translate(locale, key, { name });

/** The Shadow root of the host the widget drew into (`data-oxy-support="launcher|widget|embed"`). */
export function shadowOf(container: ParentNode, kind: 'launcher' | 'widget' | 'embed'): ShadowRoot {
  const host = container.querySelector(`[data-oxy-support="${kind}"]`);
  if (!(host instanceof HTMLElement) || host.shadowRoot === null) {
    throw new Error(`no ${kind} host with a shadow root`);
  }
  return host.shadowRoot;
}

export const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T => {
  const el = root.querySelector<T>(selector);
  if (el === null) throw new Error(`nothing matches ${selector}`);
  return el;
};

/** Types into the composer and submits it the way a visitor would, with Enter. */
export function typeAndSend(root: ParentNode, text: string): void {
  const input = $<HTMLTextAreaElement>(root, 'textarea');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  );
}

export const waitForText = (root: ParentNode, text: string) =>
  vi.waitFor(() => expect(root.textContent).toContain(text));
