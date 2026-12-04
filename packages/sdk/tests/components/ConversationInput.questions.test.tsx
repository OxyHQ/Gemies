import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The composer's keyboard way into the question docked above it, and back: ↑ in an empty field
 * moves into the card, and a card answered by keyboard hands the field the focus again.
 */

const world = vi.hoisted(() => ({
  panel: {} as {
    onKeyPress: (event: object) => void;
    inputRef: { current: { focus: () => void } | null };
  },
  card: {} as { autoFocus?: boolean; onReturnFocus: () => void },
  focusQuestion: vi.fn(() => true),
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  Platform: { OS: 'web' },
  View: ({ children }: React.PropsWithChildren) => children ?? null,
}));
vi.mock('react-native-svg', () => ({ default: 'Svg', Svg: 'Svg', Path: 'Path' }));
vi.mock('@oxy.so/bloom/chat-composer', () => ({ ComposerBanner: 'ComposerBanner' }));
vi.mock('@oxy.so/bloom/composer', () => ({
  Composer: (props: typeof world.panel) => {
    world.panel = props;
    return null;
  },
}));
vi.mock('@oxy.so/bloom/composer-loader', () => ({
  ComposerLoader: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: () => null }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('../../src/components/QuestionCard', async () => {
  const ReactModule = await import('react');
  return {
    QuestionCard: (props: typeof world.card & { ref: React.Ref<unknown> }) => {
      world.card = props;
      ReactModule.useImperativeHandle(props.ref, () => ({ focus: world.focusQuestion }));
      return null;
    },
  };
});
vi.mock('../../src/components/ComposerSuggestions', () => ({ ComposerSuggestions: () => null }));
vi.mock('../../src/components/diff/DiffCommentChips', () => ({ DiffCommentChips: () => null }));
vi.mock('../../src/components/ComposerDropZone', () => ({
  ComposerDropOverlay: () => null,
  useComposerDropTarget: () => false,
  useComposerPasteTarget: () => {},
}));
vi.mock('../../src/lib/keyboard', () => ({
  KeyboardAvoidingView: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock('../../src/hooks/useDictation', () => ({
  useDictation: () => ({ state: 'idle', errorCode: null, remainingMs: null }),
}));

import { ConversationInput } from '../../src/components/ConversationInput';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const QUESTIONS = {
  items: [{ question: 'Which?', multiSelect: false, options: [] }],
  onSubmit: () => {},
  onDismiss: () => {},
};

let renderer: ReactTestRenderer | undefined;
beforeEach(() => world.focusQuestion.mockClear());
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function mount(props: Partial<React.ComponentProps<typeof ConversationInput>> = {}) {
  act(() => {
    renderer = create(
      <ConversationInput
        value=""
        onValueChange={() => {}}
        onSubmit={() => {}}
        questions={QUESTIONS}
        {...props}
      />,
    );
  });
}

function press(key: string, extra: object = {}) {
  const event = {
    nativeEvent: { key, ...extra },
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  act(() => world.panel.onKeyPress(event));
  return event;
}

describe('the composer and the question above it', () => {
  it('moves into the question on ↑ in an empty field', () => {
    mount();
    expect(press('ArrowUp').defaultPrevented).toBe(true);
    expect(world.focusQuestion).toHaveBeenCalledTimes(1);
  });

  it('keeps ↑ for the field while it holds text, and with a modifier', () => {
    mount({ value: 'a draft' });
    press('ArrowUp');
    act(() => renderer?.unmount());
    mount();
    press('ArrowUp', { shiftKey: true });
    press('ArrowUp', { metaKey: true });
    press('ArrowDown');
    expect(world.focusQuestion).not.toHaveBeenCalled();
  });

  it('lets the host have the key first, and a taken key stays taken', () => {
    const onKeyPress = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    mount({ onKeyPress: onKeyPress as never });
    press('ArrowUp');
    expect(onKeyPress).toHaveBeenCalledTimes(1);
    expect(world.focusQuestion).not.toHaveBeenCalled();
  });

  it('leaves the key alone with nothing asked', () => {
    mount({ questions: undefined });
    expect(press('ArrowUp').defaultPrevented).toBe(false);
  });

  it('gives the field the focus back, the host’s own field when it brought one', () => {
    const focus = vi.fn();
    mount({ inputRef: { current: { focus } as never } });
    act(() => world.card.onReturnFocus());
    expect(focus).toHaveBeenCalledTimes(1);

    act(() => renderer?.unmount());
    mount();
    world.panel.inputRef.current = { focus };
    act(() => world.card.onReturnFocus());
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it('asks the card to take the focus only when the chat says so', () => {
    mount();
    expect(world.card.autoFocus).toBeUndefined();
    act(() => renderer?.unmount());
    mount({ questions: { ...QUESTIONS, autoFocus: true } });
    expect(world.card.autoFocus).toBe(true);
  });
});
