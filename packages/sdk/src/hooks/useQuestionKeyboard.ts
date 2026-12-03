import {
  type ComponentRef,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { Platform, type View } from 'react-native';
import { isEditing, type ShortcutKeyEvent } from './useApprovalShortcuts';

/** What a key pressed inside the question card asks of it. */
export type QuestionKeyCommand =
  | 'previous'
  | 'next'
  | 'first'
  | 'last'
  /** Next, or Done on the last question. */
  | 'confirm'
  | 'dismiss'
  /** Out of the free-text field, back to the options, keeping what was typed. */
  | 'leaveField'
  /** A held key: it must not answer the next question too. */
  | 'swallow';

/**
 * What a key does while the focus is in the question card. Enter, Space and the digits that pick an
 * answer are the card's own (Bloom's `Questionnaire`); this adds what it lacks. As with the
 * approval keys, a held key counts once and an input method's keys are left to it.
 */
export function questionKey(event: ShortcutKeyEvent): QuestionKeyCommand | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) {
    return undefined;
  }
  const { key } = event;
  const typing = isEditing(event.target);
  if (event.repeat && (key === 'Enter' || (!typing && /^[ 1-9]$/.test(key)))) return 'swallow';
  if (event.ctrlKey || event.metaKey) return key === 'Enter' ? 'confirm' : undefined;
  switch (key) {
    case 'ArrowUp':
      return 'previous';
    case 'ArrowDown':
      return 'next';
    case 'Home':
      return typing ? undefined : 'first';
    case 'End':
      return typing ? undefined : 'last';
    case 'Escape': {
      if (event.repeat) return 'swallow';
      const draft = typing ? (event.target as { value?: string }).value : undefined;
      return draft ? 'leaveField' : 'dismiss';
    }
    default:
      return undefined;
  }
}

/** How a host moves the keyboard into the card. */
export interface QuestionCardHandle {
  /** Focus the picked answer, or the first. `false` where there is no keyboard focus to move. */
  focus: () => boolean;
}

interface QuestionKeyboardOptions {
  /** The `testID` given to the `Questionnaire`, whose rows and buttons are found by it. */
  testID: string;
  /** Take the focus when the card appears and nothing else holds it. */
  autoFocus: boolean;
  onDismiss?: () => void;
  /** The card is about to go and it was the keyboard that sent it away. */
  onReturnFocus?: () => void;
  ref?: Ref<QuestionCardHandle>;
}

interface QuestionKeyboard {
  /** For the view around the card: where its keys are heard. */
  rootRef: RefObject<ComponentRef<typeof View> | null>;
  /** Call before the card goes: gives the focus back if the keyboard is what is leaving it. */
  leave: () => void;
  /** Hand the focus back as `leave` does, then dismiss. */
  dismiss: () => void;
}

const isWeb = () => Platform.OS === 'web';

/**
 * The question card's keyboard, on web (elsewhere the platform's own focus handling stands): the
 * arrows, Home and End move between the answers, ⌘/Ctrl+Enter goes on, Escape puts the card away as
 * its dismiss button does, and a keyboard answer hands the focus back to the composer.
 */
export function useQuestionKeyboard({
  testID,
  autoFocus,
  onDismiss,
  onReturnFocus,
  ref,
}: QuestionKeyboardOptions): QuestionKeyboard {
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  /** Whether the last thing done in the card was a key: a tap must not raise a phone's keyboard. */
  const byKeyboard = useRef(false);
  const latest = useRef({ onDismiss, onReturnFocus });
  latest.current = { onDismiss, onReturnFocus };

  const root = useCallback(
    () => (isWeb() ? (rootRef.current as unknown as HTMLElement | null) : null),
    [],
  );

  /** The answers of the question on screen, in order, the free-text field last. */
  const answers = useCallback(
    () =>
      Array.from(
        root()?.querySelectorAll<HTMLElement>(
          `[data-testid^="${testID}-option-"], [data-testid="${testID}-other-input"]`,
        ) ?? [],
      ),
    [root, testID],
  );

  const focus = useCallback(() => {
    const all = answers();
    const picked = all.find(
      (el) =>
        el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true',
    );
    const target = picked ?? all[0];
    // The card is docked in view; moving into it must not scroll the page under it.
    target?.focus({ preventScroll: true });
    return target !== undefined;
  }, [answers]);

  const leave = useCallback(() => {
    const node = root();
    if (!byKeyboard.current || !node?.contains(document.activeElement)) return;
    latest.current.onReturnFocus?.();
  }, [root]);

  const dismiss = useCallback(() => {
    leave();
    latest.current.onDismiss?.();
  }, [leave]);

  useImperativeHandle(ref, () => ({ focus }), [focus]);

  useEffect(() => {
    if (!autoFocus || !root()) return;
    const active = document.activeElement;
    if (active === null || active === document.body) focus();
  }, [autoFocus, root, focus]);

  useEffect(() => {
    const node = root();
    if (!node) return;
    const move = (to: (index: number, count: number) => number) => {
      const all = answers();
      if (all.length === 0) return;
      const index = all.indexOf(document.activeElement as HTMLElement);
      all[(to(index, all.length) + all.length) % all.length]?.focus();
    };
    const run: Record<QuestionKeyCommand, () => void> = {
      previous: () => move((index, count) => (index < 0 ? count - 1 : index - 1)),
      next: () => move((index) => index + 1),
      first: () => move(() => 0),
      last: () => move((_, count) => count - 1),
      confirm: () => node.querySelector<HTMLElement>(`[data-testid="${testID}-next"]`)?.click(),
      dismiss,
      leaveField: () => void focus(),
      swallow: () => {},
    };
    const onKeyDown = (event: KeyboardEvent) => {
      byKeyboard.current = true;
      const command = questionKey(event);
      if (command === undefined || (command === 'dismiss' && !latest.current.onDismiss)) return;
      // Heard on the way down and stopped here: the focused row would take ⌘Enter as a press, and
      // whatever is open under the card would take its Escape.
      event.preventDefault();
      event.stopPropagation();
      run[command]();
    };
    const onPointerDown = () => {
      byKeyboard.current = false;
    };
    node.addEventListener('keydown', onKeyDown, true);
    node.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      node.removeEventListener('keydown', onKeyDown, true);
      node.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [root, answers, focus, dismiss, testID]);

  return { rootRef, leave, dismiss };
}
