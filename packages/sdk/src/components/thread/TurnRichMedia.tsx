import { ContactMessage, PollMessage } from '@oxy.so/bloom/message-media';
import { toast } from '@oxy.so/bloom/toast';
import { useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { contactDestinations, placeDestination } from '../../lib/chat-card-destinations';
import { useLabels } from '../../lib/labels';
import type { ChatMessageMedia, ChatPoll } from '../../runtime/types';
import { ChatLocationCard } from './ChatLocationCard';

type Paint = { tone: 'incoming' | 'outgoing'; onColor?: string };
export type PollVote = (
  messageId: string,
  optionId: string | null,
  conversationId?: string,
) => void | Promise<void>;

function MessagePoll({
  poll,
  vote,
  ...paint
}: { poll: ChatPoll; vote?: (choice: string | null) => void | Promise<void> } & Paint) {
  const { t } = useLabels();
  const lock = useRef(false);
  const [saving, setSaving] = useState(false);
  const voted = poll.options.some((o) => o.selected);
  const commit = async (choice: string | null) => {
    if (!vote || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      await vote(choice);
    } catch {
      toast.error(t('chat.poll.voteFailed'));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <PollMessage
      {...paint}
      question={poll.question}
      options={poll.options.map((option) => ({ ...option, selected: option.selected === true }))}
      busy={saving}
      voted={voted}
      showResults={!vote}
      onVote={
        vote && !saving
          ? ([id]) => {
              if (id) void commit(id);
            }
          : undefined
      }
      onViewResults={voted && vote ? () => void commit(null) : undefined}
      viewResultsLabel={t('chat.poll.removeVote')}
      testID="gemie-poll"
    />
  );
}

export function TurnRichMedia({
  parts,
  onVote,
  ...paint
}: {
  parts: ChatMessageMedia[];
  onVote?: (choice: string | null) => void | Promise<void>;
} & Paint) {
  const { t } = useLabels();
  const open = (uri: string) => {
    void Linking.openURL(uri).catch(() => toast.error(t('chat.attachment.unavailable')));
  };
  return (
    <View style={{ gap: 8 }}>
      {parts.map((part, i) => {
        switch (part.type) {
          case 'poll':
            return <MessagePoll key={i} poll={part} vote={onVote} {...paint} />;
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
