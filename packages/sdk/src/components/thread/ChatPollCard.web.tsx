import { useContext, useState } from 'react';
import { ChatPollFallback, type ChatPollCardProps } from './ChatPollFallback';
import { ThreadViewContext } from './MessageBubbleGroup';

export function ChatPollCard(props: ChatPollCardProps) {
  const available = useContext(ThreadViewContext)?.ChatPoll;
  // Keep keyboard focus and an active hold if the optional web chunk resolves after mount.
  const [Card] = useState(() => available ?? ChatPollFallback);
  return <Card {...props} />;
}
