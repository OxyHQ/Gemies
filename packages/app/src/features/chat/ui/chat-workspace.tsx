import { AiChatContainer } from '@oxy.so/bloom/ai-chat';
import type { ReactNode } from 'react';

/**
 * The chat's frame for a screen that is not a conversation: Bloom's container with the shell's
 * top toolbar, and a layer under the content (the welcome's field).
 */
export interface ChatWorkspaceProps {
  /** The shell's `AiChatMobileTopToolbar`, above the breadcrumb. */
  topToolbar?: ReactNode;
  /** The content — a state, or the welcome's words. */
  children: ReactNode;
  /** A layer under the content, clipped to the container (the welcome's field). */
  background?: ReactNode;
}

export function ChatWorkspace({ topToolbar, children, background }: ChatWorkspaceProps) {
  return (
    <AiChatContainer
      topToolbar={topToolbar}
      background={background}
      // The background is translucent: the frame's fill shows through, with no band under the composer.
      surface={false}
      // The chat fills the card and scrolls behind the top toolbar and the composer, which float
      // over it.
      floatingChrome
    >
      {children}
    </AiChatContainer>
  );
}
