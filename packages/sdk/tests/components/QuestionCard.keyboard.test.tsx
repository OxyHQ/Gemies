import type React from 'react';
import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The question card by keyboard (web). Bloom's `Questionnaire` picks on Enter, Space and the digits;
 * what is added here: the card takes a focus nobody holds, the arrows, Home and End move between the
 * answers, ⌘/Ctrl+Enter goes on, Escape puts it away, a held key counts once, and a keyboard answer
 * hands the focus back to the composer while a tap does not.
 */

const drawn = vi.hoisted(() => ({
  platform: 'web',
  card: {} as {
    testID: string;
    onComplete: (answers: object) => void;
    onDismiss?: () => void;
  },
}));

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  return {
    ...(await import('../support/style-stubs')).reactNativeStyles,
    Platform: {
      get OS() {
        return drawn.platform;
      },
    },
    View: ReactModule.forwardRef(({ children }: React.PropsWithChildren, ref: React.Ref<unknown>) =>
      ReactModule.createElement('View', { ref }, children),
    ),
  };
});
vi.mock('@oxy.so/bloom/questionnaire', () => ({
  Questionnaire: (props: typeof drawn.card) => {
    drawn.card = props;
    return null;
  },
}));
vi.mock('@oxy.so/bloom/typography', () => ({ Muted: () => null }));

import { QuestionCard } from '../../src/components/QuestionCard';
import { questionKey, type QuestionCardHandle } from '../../src/hooks/useQuestionKeyboard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const QUESTIONS = [
  { question: 'Which?', multiSelect: false, options: [{ label: 'One' }, { label: 'Two' }] },
];

const body = { name: 'body' };
let active: unknown = body;
let clicked: string[] = [];

/** An answer's element: it takes the focus, and says whether it is picked. */
function element(name: string, picked = false) {
  const self = {
    name,
    picked,
    focus: () => {
      active = self;
    },
    getAttribute: (attribute: string) =>
      attribute === 'aria-pressed' ? String(self.picked) : null,
    click: () => void clicked.push(name),
  };
  return self;
}

let options: ReturnType<typeof element>[];
let nextButton: ReturnType<typeof element>;
let dismissButton: ReturnType<typeof element>;
let listeners: Map<string, (event: object) => void>;

const node = {
  querySelectorAll: () => options,
  querySelector: (selector: string) =>
    selector === `[data-testid="${drawn.card.testID}-next"]` ? nextButton : null,
  contains: (el: unknown) => [...options, nextButton, dismissButton].includes(el as never),
  addEventListener: (type: string, listener: (event: object) => void) =>
    listeners.set(type, listener),
  removeEventListener: (type: string) => listeners.delete(type),
};

const onSubmit = vi.fn();
const onDismiss = vi.fn();
const onReturnFocus = vi.fn();
let renderer: ReactTestRenderer | undefined;
let handle: React.RefObject<QuestionCardHandle | null>;

function mount(props: Partial<React.ComponentProps<typeof QuestionCard>> = {}) {
  handle = createRef();
  act(() => {
    renderer = create(
      <QuestionCard
        ref={handle}
        questions={QUESTIONS}
        onSubmit={onSubmit}
        onDismiss={onDismiss}
        onReturnFocus={onReturnFocus}
        {...props}
      />,
      { createNodeMock: () => node },
    );
  });
}

function key(name: string, extra: object = {}) {
  const event = {
    key: name,
    target: active,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  };
  act(() => listeners.get('keydown')?.(event));
  return event;
}
const focused = () => (active as { name: string }).name;

beforeEach(() => {
  drawn.platform = 'web';
  active = body;
  clicked = [];
  options = [element('one'), element('two'), element('other')];
  nextButton = element('next');
  dismissButton = element('dismiss');
  listeners = new Map();
  vi.stubGlobal('document', {
    body,
    get activeElement() {
      return active;
    },
  });
  onSubmit.mockReset();
  onDismiss.mockReset();
  onReturnFocus.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

describe('the question card’s focus', () => {
  it('takes it when nothing holds it', () => {
    mount({ autoFocus: true });
    expect(focused()).toBe('one');
  });

  it('leaves it where it is: with the composer, or when not asked to take it', () => {
    const composer = element('composer');
    active = composer;
    mount({ autoFocus: true });
    expect(focused()).toBe('composer');
    act(() => renderer?.unmount());

    active = body;
    mount();
    expect(active).toBe(body);
  });

  it('is moved in by the host, to the picked answer when there is one', () => {
    mount();
    expect(handle.current?.focus()).toBe(true);
    expect(focused()).toBe('one');
    options[1]!.picked = true;
    handle.current?.focus();
    expect(focused()).toBe('two');
  });
});

describe('the question card’s keys', () => {
  it('moves with the arrows, around the ends, and with Home and End', () => {
    mount({ autoFocus: true });
    const down = key('ArrowDown');
    expect(focused()).toBe('two');
    expect(down.preventDefault).toHaveBeenCalled();
    expect(down.stopPropagation).toHaveBeenCalled();
    key('ArrowDown');
    key('ArrowDown');
    expect(focused()).toBe('one');
    key('ArrowUp');
    expect(focused()).toBe('other');
    key('Home');
    expect(focused()).toBe('one');
    key('End');
    expect(focused()).toBe('other');
  });

  it('comes back to the answers from the rest of the card', () => {
    mount();
    active = nextButton;
    key('ArrowDown');
    expect(focused()).toBe('one');
    active = nextButton;
    key('ArrowUp');
    expect(focused()).toBe('other');
  });

  it('goes on with ⌘ or Ctrl and Enter, and leaves a plain Enter to the row', () => {
    mount({ autoFocus: true });
    const plain = key('Enter');
    expect(clicked).toEqual([]);
    expect(plain.preventDefault).not.toHaveBeenCalled();
    key('Enter', { ctrlKey: true });
    key('Enter', { metaKey: true });
    expect(clicked).toEqual(['next', 'next']);
  });

  it('keeps a held key from answering again', () => {
    mount({ autoFocus: true });
    for (const name of ['Enter', ' ', '2']) {
      const event = key(name, { repeat: true });
      expect(event.stopPropagation).toHaveBeenCalled();
    }
    expect(clicked).toEqual([]);
  });

  it('dismisses on Escape and hands the focus back first', () => {
    mount({ autoFocus: true });
    const order: string[] = [];
    onReturnFocus.mockImplementation(() => order.push('focus'));
    onDismiss.mockImplementation(() => order.push('dismiss'));
    const dismissal = key('Escape');
    expect(order).toEqual(['focus', 'dismiss']);
    expect(dismissal.stopPropagation).toHaveBeenCalled();
  });

  it('leaves Escape alone when the card cannot be dismissed', () => {
    mount({ autoFocus: true, onDismiss: undefined });
    const dismissal = key('Escape');
    expect(dismissal.preventDefault).not.toHaveBeenCalled();
    expect(drawn.card.onDismiss).toBeUndefined();
  });

  it('steps out of a field with a draft on Escape, and dismisses from an empty one', () => {
    mount();
    const field = { tagName: 'INPUT', value: 'half an answer' };
    key('Escape', { target: field });
    expect(onDismiss).not.toHaveBeenCalled();
    expect(focused()).toBe('one');
    key('Escape', { target: { tagName: 'INPUT', value: '' } });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('after an answer', () => {
  it('hands the focus to the composer when the keyboard gave it', () => {
    mount({ autoFocus: true });
    key('Enter');
    act(() => drawn.card.onComplete({ q0: { values: ['1'] } }));
    expect(onReturnFocus).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('Which?\n→ Two');
  });

  it('leaves the focus alone after a tap or a click, which would raise a phone’s keyboard', () => {
    mount({ autoFocus: true });
    key('ArrowDown');
    act(() => listeners.get('pointerdown')?.({}));
    act(() => drawn.card.onComplete({ q0: { values: ['0'] } }));
    act(() => drawn.card.onDismiss?.());
    expect(onReturnFocus).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('leaves the focus alone when it is already elsewhere', () => {
    mount({ autoFocus: true });
    key('ArrowDown');
    active = element('elsewhere');
    act(() => drawn.card.onComplete({}));
    expect(onReturnFocus).not.toHaveBeenCalled();
  });
});

describe('off the web', () => {
  it('listens to nothing and moves no focus', () => {
    drawn.platform = 'ios';
    mount({ autoFocus: true });
    expect(listeners.size).toBe(0);
    expect(handle.current?.focus()).toBe(false);
    act(() => drawn.card.onComplete({}));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('questionKey', () => {
  it('ignores a taken or composing key and one with Alt or Shift', () => {
    for (const extra of [
      { defaultPrevented: true },
      { isComposing: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      expect(questionKey({ key: 'ArrowDown', ...extra })).toBeUndefined();
    }
  });

  it('leaves the caret keys and the letters of a field to it', () => {
    const target = { tagName: 'INPUT', value: 'x' };
    expect(questionKey({ key: 'Home', target })).toBeUndefined();
    expect(questionKey({ key: 'End', target })).toBeUndefined();
    expect(questionKey({ key: ' ', repeat: true, target })).toBeUndefined();
    expect(questionKey({ key: 'a' })).toBeUndefined();
    expect(questionKey({ key: 'ArrowDown', ctrlKey: true })).toBeUndefined();
  });
});
