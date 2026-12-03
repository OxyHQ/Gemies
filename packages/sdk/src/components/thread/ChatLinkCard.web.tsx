import { LinkPreviewMessage, type LinkPreviewMessageProps } from '@oxy.so/bloom/message-media';
import { useContext, useState } from 'react';
import { ThreadViewContext } from './MessageBubbleGroup';

export function ChatLinkCard(props: LinkPreviewMessageProps) {
  const available = useContext(ThreadViewContext)?.ChatLink;
  const [Card] = useState(() => available ?? LinkPreviewMessage);
  return <Card {...props} />;
}
