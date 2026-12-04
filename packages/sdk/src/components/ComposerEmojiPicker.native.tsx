import { ComposerEmojiButton } from '@oxy.so/bloom/chat-composer';
import { KeyboardController } from 'react-native-keyboard-controller';
import { useLabels } from '../lib/labels';
import type { ComposerEmojiPickerProps } from './ComposerEmojiPicker';

export function ComposerEmojiPicker({ inputRef, onKeyboardHint }: ComposerEmojiPickerProps) {
  const { t } = useLabels();
  const openKeyboard = () => {
    const field = inputRef.current;
    if (!field) return;
    if (!field.isFocused()) {
      field.focus();
    } else if (!KeyboardController.isVisible()) {
      // Back can hide the IME while the editor remains focused. React Native's
      // ref.focus() is then a no-op; the controller asks the same editor's IME.
      KeyboardController.setFocusTo('current');
    } else {
      onKeyboardHint();
    }
  };
  return (
    <ComposerEmojiButton
      label={t('composer.insertEmoji')}
      accessibilityHint={t('composer.keyboardEmojiHint')}
      onRequestKeyboard={openKeyboard}
      testID="gemie-composer-emoji"
    />
  );
}
