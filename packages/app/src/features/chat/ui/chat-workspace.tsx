import { AiChatContainer } from '@oxy.so/bloom/ai-chat';
import type { ReactNode } from 'react';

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
  );
}
