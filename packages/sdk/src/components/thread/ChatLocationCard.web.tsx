import { useContext, useState } from 'react';
import { ChatLocationFallback, type ChatLocationCardProps } from './ChatLocationFallback';
import { ThreadViewContext } from './MessageBubbleGroup';

export function ChatLocationCard(props: ChatLocationCardProps) {
  const available = useContext(ThreadViewContext)?.ChatLocation;
  // Keep keyboard focus and an active hold if the optional web chunk resolves after mount.
  const [Card] = useState(() => available ?? ChatLocationFallback);
  return <Card {...props} />;
}
