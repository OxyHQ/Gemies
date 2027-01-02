import { vi } from 'vitest';

export interface Rendered {
  id: string;
  host: HTMLElement;
  options: Record<string, unknown>;
}

/**
 * A fake `window.turnstile`. With `solve: 'auto'` every widget hands out a token on its own; with
 * `'manual'` it waits for `callback()` / `error()`, so a test can look at the widget while it works.
 */
export function fakeTurnstile(solve: 'auto' | 'manual' = 'auto') {
  const rendered: Rendered[] = [];
  const removed: string[] = [];
  const api = {
    render: vi.fn((host: HTMLElement, options: Record<string, unknown>) => {
      const id = `widget-${rendered.length + 1}`;
      rendered.push({ id, host, options });
      if (solve === 'auto') {
        queueMicrotask(() => (options.callback as (token: string) => void)(`ts-token-${id}`));
      }
      return id;
    }),
    remove: vi.fn((id: string) => void removed.push(id)),
  };
  (window as { turnstile?: unknown }).turnstile = api;
  return {
    api,
    rendered,
    removed,
    callback: (token = 'ts-token') =>
      (rendered.at(-1)?.options.callback as ((token: string) => void) | undefined)?.(token),
    error: () => (rendered.at(-1)?.options['error-callback'] as (() => void) | undefined)?.(),
    uninstall: () => {
      delete (window as { turnstile?: unknown }).turnstile;
    },
  };
}
