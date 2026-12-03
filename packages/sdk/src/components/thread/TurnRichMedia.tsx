import { ContactMessage } from '@oxy.so/bloom/message-media';
import { toast } from '@oxy.so/bloom/toast';
import { memo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { contactDestinations, placeDestination } from '../../lib/chat-card-destinations';
import { useLabels } from '../../lib/labels';
import type { ChatMessageMedia, ChatPoll } from '../../runtime/types';
import { ChatPollCard } from './ChatPollCard';
import { ChatLocationCard } from './ChatLocationCard';

type Paint = { tone: 'incoming' | 'outgoing'; onColor?: string };
export type PollVote = (
  messageId: string,
  optionId: string | null,
  conversationId?: string,
) => void | Promise<void>;

type VoteProps = { messageId?: string; conversationId?: string; onVote?: PollVote };

// Streaming writes elsewhere in the thread should preserve focus in a ballot.
const MessagePoll = memo(function MessagePoll({
  poll,
  onVote,
  messageId,
  conversationId,
  ...paint
}: { poll: ChatPoll } & VoteProps & Paint) {
  const { t } = useLabels();
  const lock = useRef(false);
  const [saving, setSaving] = useState(false);
  const voted = poll.options.some((o) => o.selected);
  const commit = async (choice: string | null) => {
    if (!messageId || !onVote || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      await onVote(messageId, choice, conversationId);
    } catch {
      toast.error(t('chat.poll.voteFailed'));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <ChatPollCard
      {...paint}
      question={poll.question}
      options={poll.options}
      busy={saving}
      results={voted || !onVote}
      onVote={onVote ? commit : undefined}
      undoLabel={voted && onVote ? t('chat.poll.removeVote') : ''}
      hint={t('chat.poll.hint')}
      formatCount={(count) => t('chat.poll.count', { count })}
    />
  );
});

export function TurnRichMedia({
  parts,
  messageId,
  conversationId,
  onVote,
  ...paint
}: { parts: ChatMessageMedia[] } & VoteProps & Paint) {
  const { t } = useLabels();
  const open = (uri: string) => {
    void Linking.openURL(uri).catch(() => toast.error(t('chat.attachment.unavailable')));
  };
  return (
    <View style={{ gap: 8 }}>
      {parts.map((part, i) => {
        switch (part.type) {
          case 'poll':
            return (
              <MessagePoll
                key={i}
                poll={part}
                messageId={messageId}
                conversationId={conversationId}
                onVote={onVote}
                {...paint}
              />
            );
          case 'location': {
            const label = t('composer.rich.location');
            const title = part.title ?? label;
            const address = part.address ?? `${part.latitude}, ${part.longitude}`;
            return (
              <ChatLocationCard
                key={i}
                {...paint}
                title={title}
                address={address}
                accessibilityLabel={[label, title, address].filter(Boolean).join(' · ')}
                onPress={() => open(placeDestination(part.latitude, part.longitude))}
              />
            );
          }
          case 'contact': {
            const { call, email } = contactDestinations(part.phone, part.email);
            return (
              <ContactMessage
                key={i}
                {...paint}
                name={part.name}
                detail={[part.phone, part.email].filter(Boolean).join(' · ')}
                messageLabel={t('chat.contact.call')}
                onMessage={call ? () => open(call) : undefined}
                addLabel={t('chat.contact.email')}
                onAdd={email ? () => open(email) : undefined}
                testID="gemie-contact"
              />
            );
          }
        }
      })}
    </View>
  );
}
