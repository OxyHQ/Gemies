import { useEffect } from 'react';
import { Platform } from 'react-native';

/** What a shortcut does; each is absent when the question does not offer it. */
export interface ApprovalShortcutActions {
  readonly approve?: () => void;
  readonly approveForSession?: () => void;
  readonly decline?: () => void;
}

/** The key that does each thing, so the buttons can name it. */
export const APPROVAL_SHORTCUT_KEYS = {
  approve: 'Y',
  approveForSession: 'A',
  decline: 'N',
} as const;

/** The part of a key event the shortcuts read. */
export interface ShortcutKeyEvent {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly isComposing?: boolean;
  /** The key is being held down. */
  readonly repeat?: boolean;
  readonly defaultPrevented?: boolean;
  readonly target?: unknown;
  preventDefault?: () => void;
}

/** Whether keys typed here are text: a field, or anything the person can edit. */
export function isEditing(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (el === null || typeof el !== 'object') return false;
  const tag = el.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
}

/**
 * What a key does to the question: `Y` approves it once, `A` allows it for the session, `N`
 * declines it. Only a bare key pressed once counts — a held key must not answer the next question
 * too — and not while the person is typing: the composer is where they write the reply that
 * declines with feedback, and its letters are theirs. `Escape` is left alone: it closes whatever
 * is open over the chat, and closing something must not decline a request.
 */
export function approvalShortcut(
  event: ShortcutKeyEvent,
  actions: ApprovalShortcutActions,
): (() => void) | undefined {
  if (event.defaultPrevented || event.isComposing || event.repeat) return undefined;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return undefined;
  if (isEditing(event.target)) return undefined;
  switch (event.key) {
    case 'y':
    case 'Y':
      return actions.approve;
    case 'a':
    case 'A':
      return actions.approveForSession;
    case 'n':
    case 'N':
      return actions.decline;
    default:
      return undefined;
  }
}

/**
 * The keyboard shortcuts of the question the composer's bar shows, on web (there is no keyboard to
 * speak of elsewhere). `target` is where keys are heard: the document, unless a test brings its own.
 */
export function useApprovalShortcuts(
  actions: ApprovalShortcutActions | undefined,
  target:
    | Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
    | undefined = Platform.OS === 'web'
    ? (globalThis as { document?: Document }).document
    : undefined,
): void {
  useEffect(() => {
    if (actions === undefined || target === undefined) return;
    const onKeyDown = (event: Event) => {
      const run = approvalShortcut(event as unknown as ShortcutKeyEvent, actions);
      if (run === undefined) return;
      (event as unknown as ShortcutKeyEvent).preventDefault?.();
      run();
    };
    target.addEventListener('keydown', onKeyDown);
    return () => target.removeEventListener('keydown', onKeyDown);
  }, [actions, target]);
}
