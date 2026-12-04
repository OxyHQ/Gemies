import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import type { TextInputHandle } from '../../src/lib/text-input';
import { ComposerEmojiPicker } from '../../src/components/ComposerEmojiPicker.native';

const { showKeyboard, isVisible } = vi.hoisted(() => ({
  showKeyboard: vi.fn(),
  isVisible: vi.fn(),
}));

vi.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { setFocusTo: showKeyboard, isVisible },
}));
vi.mock('@oxy.so/bloom/chat-composer', () => ({
  ComposerEmojiButton: (props: Record<string, unknown>) => React.createElement('button', props),
}));
vi.mock('../../src/lib/labels', () => ({
  useLabels: () => ({ t: (key: string) => key }),
}));

let renderer: ReactTestRenderer | undefined;

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  vi.resetAllMocks();
});

it('uses the same editor for first focus, Android Back and the visible keyboard', () => {
  const input = { isFocused: vi.fn(), focus: vi.fn() };
  const insertEmoji = vi.fn();
  const onKeyboardHint = vi.fn();
  const inputRef = { current: input as unknown as TextInputHandle };
  act(() => {
    renderer = create(<ComposerEmojiPicker {...{ inputRef, onKeyboardHint, insertEmoji }} />);
  });
  const press = () => renderer!.root.findByType('button').props.onRequestKeyboard();
  input.isFocused.mockReturnValue(false);
  act(press);
  expect(input.focus).toHaveBeenCalledTimes(1);
  expect(showKeyboard).not.toHaveBeenCalled();

  input.isFocused.mockReturnValue(true);
  isVisible.mockReturnValue(false);
  act(press);
  expect(showKeyboard).toHaveBeenCalledExactlyOnceWith('current');

  isVisible.mockReturnValue(true);
  act(press);
  expect(onKeyboardHint).toHaveBeenCalledTimes(1);
  expect(input.focus).toHaveBeenCalledTimes(1);
  expect(showKeyboard).toHaveBeenCalledTimes(1);
  expect(insertEmoji).not.toHaveBeenCalled();
});
