import { DEFAULT_ACCENT_COLOR } from './config';
import type { SupportController } from './controller';
import { type MessageKey, translate } from './i18n';

/**
 * The DOM helpers of the widget's views. Every string the visitor or the server supplies goes in
 * as text (`textContent` / text nodes), never as markup.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export type Props = Record<string, string | boolean | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children);
  return el;
}

export function svg(...paths: string[]): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of [
    ['viewBox', '0 0 24 24'],
    ['fill', 'none'],
    ['stroke', 'currentColor'],
    ['stroke-width', '2'],
    ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'],
    ['aria-hidden', 'true'],
    ['focusable', 'false'],
  ] as const) {
    el.setAttribute(name, value);
  }
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    el.append(path);
  }
  return el;
}

export const ICONS = {
  chat: () => svg('M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.2-4.4A8 8 0 1 1 21 12z'),
  close: () => svg('M6 6l12 12', 'M18 6L6 18'),
  send: () => svg('M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z'),
  plus: () => svg('M12 5v14', 'M5 12h14'),
};

/** The launcher button of each controller, so closing the panel can hand focus back to it. */
export const launchers = new WeakMap<SupportController, HTMLElement>();

export const setText = (el: Node, value: string): void => {
  if (el.textContent !== value) el.textContent = value;
};

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/g;

/** Text with its http(s) links made clickable; everything else stays text. */
export function setRichText(el: HTMLElement, text: string): void {
  if (el.dataset.text === text) return;
  el.dataset.text = text;
  el.replaceChildren();
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    const start = match.index ?? 0;
    let href: string | undefined;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') href = parsed.href;
    } catch {
      href = undefined;
    }
    if (href === undefined) continue;
    el.append(text.slice(last, start));
    el.append(h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = start + url.length;
  }
  el.append(text.slice(last));
}

/** `template` with its `{email}` made a mail link. */
export function setEmailSentence(el: HTMLElement, template: string, email: string): void {
  const [before = '', after = ''] = template.split('{email}');
  const key = `${template}|${email}`;
  if (el.dataset.text === key) return;
  el.dataset.text = key;
  el.replaceChildren(before, h('a', { href: `mailto:${email}`, class: 'link' }, email), after);
}

/**
 * How the widget presents itself: the host's `branding` wins over the gemie the server names, and
 * while neither is known the name is the localized "Support" and the colour the default.
 */
export function appearance(controller: SupportController) {
  const { branding, locale } = controller.getConfig();
  const { identity } = controller.getState();
  return {
    name: branding.name ?? identity?.name ?? translate(locale, 'defaultName'),
    avatarUrl: branding.logoUrl ?? identity?.avatarUrl,
    accentColor: branding.accentColor ?? identity?.accentColor ?? DEFAULT_ACCENT_COLOR,
  };
}

/** `t(key)` in the widget's language; every message can carry the gemie's `{name}`. */
export const translator =
  (controller: SupportController) => (key: MessageKey, vars?: Record<string, string>) =>
    translate(controller.getConfig().locale, key, {
      name: appearance(controller).name,
      ...vars,
    });
