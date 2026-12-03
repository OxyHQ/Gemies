import { AgentAvatarProvider } from '@oxy.so/bloom/agent-avatar';
import type { AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { RiArrowLeftLine } from '@oxy.so/bloom/icons/RiArrowLeftLine';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { Text } from '@oxy.so/bloom/typography';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { BubblesProvider } from '../lib/bubbles';
import { useLabels } from '../lib/labels';
import { type GemieChatParticipants, participantOf } from '../lib/participants';
import { useConversation, useGemieExchange } from '../runtime/conversations';
import type { GemieExchangeAddress } from '../runtime/gemie-conversations';
import { useRealtimeEvent } from '../realtime/react';
import type { RoomEvent } from '../runtime/room-events';
import { createRoomLedger } from '../runtime/room-events';
import type { Message } from '../runtime/types';
import { useRoomEvents } from '../runtime/use-room-events';
import { GemieParticipants } from './GemieParticipants';
import { GemieThread } from './thread/GemieThread';
import { createTokenStyles } from '@oxy.so/bloom/theme';

export interface GemieBetweenGemiesProps extends GemieExchangeAddress {
  /** Back to wherever it was opened from. */
  onBack: () => void;
}

type Agent = NonNullable<Message['agentInfo']>;

/** Who talks in it: the two gemies the server names, or, before it answers, whoever spoke. */
function membersOf(members: readonly Agent[] | undefined, messages: readonly Message[]): Agent[] {
  if (members && members.length > 0) return [...members];
  const seen = new Map<string, Agent>();
  for (const message of messages) {
    if (message.agentInfo && !seen.has(message.agentInfo.id)) {
      seen.set(message.agentInfo.id, message.agentInfo);
    }
  }
  return [...seen.values()];
}

/**
 * A conversation between gemies, read-only, in the same thread the person reads their own
 * conversations in: every turn under its gemie's name and avatar, its tool steps and thought
 * panel where it has them, the time it was said. While the gemies are still talking it streams,
 * through the conversation's `room` frames on the realtime socket, exactly as a group room does. There is no
 * composer: the person reads it and never writes in it (the API refuses a turn there).
 *
 * The chat draws it over itself when its card is pressed; an app may also give it a screen of its
 * own (a route to the conversation), where it is the whole page.
 */
export function GemieBetweenGemies(props: GemieBetweenGemiesProps) {
  // Keyed, so another conversation starts with nothing of this one's: its messages, its ledger.
  return (
    <ConversationBetweenGemies
      key={JSON.stringify([props.conversationId, props.chainId])}
      {...props}
    />
  );
}

function ConversationBetweenGemies({ conversationId, chainId, onBack }: GemieBetweenGemiesProps) {
  const styles = useStyles();
  const { t, back } = useLabels();
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const pair = useConversation(chainId === undefined ? conversationId : undefined);
  const exchange = useGemieExchange(chainId === undefined ? undefined : conversationId, chainId);
  const {
    value: data,
    status,
    isLoading,
    isFetching,
    refresh,
  } = chainId === undefined ? pair : exchange;
  const read = data?.messages;
  const loading = read === undefined && (isLoading || isFetching || status === 'idle');
  const [messages, setMessages] = useState<Message[]>([]);
  const failed = messages.length === 0 && read === undefined && status === 'error' && !isFetching;
  // Which live reply each room event draws, for as long as this conversation is open.
  const [ledger] = useState(createRoomLedger);

  // Opened, it is read fresh: the gemies may have said more since it was last loaded.
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!read) return;
    const stored = new Set(read.map(({ id }) => id));
    setMessages((current) => [
      ...read,
      // The snapshot can predate a reply that already finished on the socket.
      ...current.filter((message) => !stored.has(message.id)),
    ]);
  }, [read]);
  useRoomEvents(conversationId, ledger, setMessages, undefined, chainId);
  useRealtimeEvent('room', (frame) => {
    if (chainId === undefined) return;
    const event = frame.data as RoomEvent;
    if (event.conversationId !== conversationId || event.chainId !== chainId) return;
    if (event.event === 'alia.agent_start' || event.event === 'group.idle') void refresh();
  });

  const participants = useMemo<GemieChatParticipants | null>(() => {
    const [first, ...rest] = membersOf(data?.members, messages).map(participantOf);
    return first === undefined
      ? null
      : {
          lead: { ...first, isAlia: false, starters: [] },
          joined: rest,
          ...(chainId === undefined ? { conversationId } : {}),
        };
  }, [chainId, conversationId, data?.members, messages]);

  return (
    <AgentAvatarProvider>
      <View style={styles.screen} testID="gemie-conversation">
        <PageHeader
          leading={
            <Button.Group accessibilityLabel={back}>
              <Button
                iconOnly
                leadingIcon={RiArrowLeftLine}
                accessibilityLabel={back}
                onPress={onBack}
              />
            </Button.Group>
          }
          title={
            participants ? (
              <GemieParticipants participants={participants} />
            ) : (
              t('chat.betweenGemiesTitle')
            )
          }
          titleAlign="center"
          scrim="none"
          sticky={false}
          safeArea={false}
        />
        <Text style={styles.footnote}>{t('chat.betweenGemiesNotice')}</Text>
        {failed ? (
          <View style={styles.failure} testID="gemie-conversation-error">
            <Text accessibilityRole="alert">{t('chat.betweenGemiesLoadFailed')}</Text>
            <Button onPress={() => void refresh()}>{t('chat.retry')}</Button>
          </View>
        ) : (
          <BubblesProvider value>
            <GemieThread
              messages={messages}
              conversationId={conversationId}
              isLoading={false}
              conversationLoading={loading}
              threadRef={threadRef}
              readOnly
            />
          </BubblesProvider>
        )}
      </View>
    </AgentAvatarProvider>
  );
}

const useStyles = createTokenStyles((t) => ({
  screen: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', backgroundColor: t.background },
  failure: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 16,
  },
  footnote: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    textAlign: 'center',
    fontSize: 12,
    color: t.mutedForeground,
    lineHeight: 16,
  },
}));
