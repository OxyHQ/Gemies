import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import type { ShortcutKeyEvent } from './useApprovalShortcuts';

/** Where keys are heard. A test brings its own. */
export type ShortcutTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/**
 * Every chat on screen that offers find, the newest last: a sheet over a screen has two, and only
 * the one on top answers.
 */
const owners: object[] = [];

/** ⌘F on a Mac, Ctrl+F elsewhere. Ctrl+F on a Mac moves the caret and stays the field's. */
export function isFindShortcut(event: ShortcutKeyEvent, mac: boolean): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return false;
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return modifier === true && event.key.toLowerCase() === 'f';
}

function isMac(): boolean {
  const platform = (globalThis as { navigator?: { platform?: string } }).navigator?.platform;
  return /mac|iphone|ipad/i.test(platform ?? '');
}

/**
 * The web shortcut for find in the thread. The browser's own find cannot see the rows above the
 * thread's mounted window, so while a chat offers find it takes the key; `undefined` leaves the
 * key to the browser. Heard in the capture phase, because a text field stops its keys bubbling.
 */
export function useFindShortcut(
  open: (() => void) | undefined,
  target: ShortcutTarget | undefined = Platform.OS === 'web'
    ? (globalThis as { window?: Window }).window
    : undefined,
): void {
  const latest = useRef(open);
  latest.current = open;
  const enabled = open !== undefined;

  useEffect(() => {
    if (!enabled || target === undefined) return;
    const owner = {};
    owners.push(owner);
    const onKeyDown = (event: Event) => {
      const key = event as unknown as ShortcutKeyEvent;
      if (owners.at(-1) !== owner || !isFindShortcut(key, isMac())) return;
      key.preventDefault?.();
      latest.current?.();
    };
    target.addEventListener('keydown', onKeyDown, true);
    return () => {
      owners.splice(owners.indexOf(owner), 1);
      target.removeEventListener('keydown', onKeyDown, true);
    };
  }, [enabled, target]);
}
