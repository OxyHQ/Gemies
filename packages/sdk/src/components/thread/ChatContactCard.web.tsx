import { useContext, useState } from 'react';
import { ChatContactFallback, type ChatContactCardProps } from './ChatContactFallback';
import { ThreadViewContext } from './MessageBubbleGroup';

export function ChatContactCard(props: ChatContactCardProps) {
  const available = useContext(ThreadViewContext)?.ChatContact;
  const [Card] = useState(() => available ?? ChatContactFallback);
  return <Card {...props} />;
}
