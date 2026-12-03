import { AiChatContainer } from '@oxy.so/bloom/ai-chat';
import { useContext, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NavigationOriginContext } from '@/shared/platform/navigation-origin';
import { KeyboardAvoidingView } from '@/shared/platform/keyboard';

/**
 * One native keyboard authority resizes the chat's frame, so the composer is never behind it.
 * Every chat screen stands in one — the conversation (the SDK's `GemieChatContent`) and the
 * welcome and loading states around it.
 */
export function KeyboardFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const origin = useContext(NavigationOriginContext);
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      // The controller expects a window coordinate. Include chrome above the navigator
      // as well as the safe area still consumed by the conversation's own shell.
      keyboardVerticalOffset={origin + insets.top}
    >
      {children}
    </KeyboardAvoidingView>
  );
}

/**
 * The chat's frame for a screen that is not a conversation: Bloom's container with the shell's
 * header, and a layer under the content (the welcome's field).
 */
export interface ChatWorkspaceProps {
  /** The shell's `AiChatMobileHeader`, above the breadcrumb. */
  header?: ReactNode;
  /** The content — a state, or the welcome's words. */
  children: ReactNode;
  /** A layer under the content, clipped to the container (the welcome's field). */
  background?: ReactNode;
}

export function ChatWorkspace({ header, children, background }: ChatWorkspaceProps) {
  return (
    <KeyboardFrame>
      <AiChatContainer
        header={header}
        background={background}
        // The background is translucent: the frame's fill shows through, with no band under the composer.
        surface={false}
        // The chat fills the card and scrolls behind the header and the composer, which float
        // over it.
        floatingChrome
      >
        {children}
      </AiChatContainer>
    </KeyboardFrame>
  );
}
