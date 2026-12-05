import { MessageSelectionTopToolbar, useMessageSelection } from './thread/MessageSelection';
import { MessageSelectionContext } from './thread/message-selection-context';
import { AgentAvatarProvider } from '@oxy.so/bloom/agent-avatar';
import * as AiChat from '@oxy.so/bloom/ai-chat';
import type { AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { TopToolbar } from '@oxy.so/bloom/top-toolbar';
import { Text } from '@oxy.so/bloom/typography';
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { IDLE_INTENSITY } from '../hooks/useAmbientWave';
import { BubblesProvider } from '../lib/bubbles';
import { useLabels } from '../lib/labels';
import { type GemieChatParticipants, participantOf } from '../lib/participants';
import type { GemieRuntimeHost } from '../runtime/config';
import { useGemieExchange } from '../runtime/conversations';
import { mergeExchangeHead } from '../runtime/message-history';
import { useOxy } from '@oxy.so/services/ui/client';
import type { GemieExchangeAddress } from '../runtime/gemie-conversations';
import { useRealtimeEvent } from '../realtime/react';
import type { RoomEvent } from '../runtime/room-events';
import { createRoomLedger } from '../runtime/room-events';
import type { Message } from '../runtime/types';
import { useRoomEvents } from '../runtime/use-room-events';
import { AmbientField } from './AmbientField';
import { GemieConversationFrame } from './GemieConversationFrame';
import { gemieParticipantsTitle } from './GemieParticipants';
import { ExchangeThread } from './thread/ExchangeThread';
import type { GemieThreadProps } from './thread/GemieThread';
import { createTokenStyles, useTheme } from '@oxy.so/bloom/theme';

// Earlier hosts inset the complete panel and therefore already clear this top toolbar.
const TopToolbarInset = 'AiChatTopToolbarInset' in AiChat ? AiChat.AiChatTopToolbarInset : Fragment;

export interface GemieBetweenGemiesProps extends GemieExchangeAddress {
  /** Back to wherever it was opened from. */
  onBack: () => void;
  onOpenDirectChat?: GemieRuntimeHost['openDirectChat'];
  /** Draw a themed surface for a standalone route. Use false inside a shared conversation frame. */
  surface?: boolean;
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

/** The route keeps this backdrop mounted through loading, retry and the read-only transcript. */
export function GemieExchangeFrame({
  children,
  isFocused = true,
}: {
  children: ReactNode;
  isFocused?: boolean;
}) {
  const { isDark } = useTheme();
  return (
    <GemieConversationFrame
      background={
        <AmbientField
          layout="screen"
          intensity={IDLE_INTENSITY}
          isDarkMode={isDark}
          paused={!isFocused}
        />
      }
    >
      {children}
    </GemieConversationFrame>
  );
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
export function GemieBetweenGemies({ surface = true, ...props }: GemieBetweenGemiesProps) {
  const { user } = useOxy();
  // Switching accounts or exchanges starts a new ledger while the standalone frame is retained.
  const transcript = (
    <ConversationBetweenGemies
      key={JSON.stringify([user?.id, props.conversationId, props.chainId])}
      {...props}
    />
  );
  return surface ? <GemieExchangeFrame>{transcript}</GemieExchangeFrame> : transcript;
}

function ConversationBetweenGemies({
  conversationId,
  chainId,
  onBack,
  onOpenDirectChat,
}: GemieBetweenGemiesProps) {
  const {
    value: data,
    status,
    isLoading,
    isFetching,
    refresh,
  } = useGemieExchange(conversationId, chainId, false, null);
  const confirmed = useRef(new Set<string>());
  const previousHead = useRef<string[]>([]);
  const requested = useRef<string | undefined>(undefined);
  const [pageRequest, setPageRequest] = useState<string>();
  const [olderCursor, setOlderCursor] = useState<string | null>();
  const page = useGemieExchange(
    pageRequest ? conversationId : undefined,
    chainId,
    false,
    pageRequest,
  );
  const next = olderCursor === undefined ? data?.nextCursor : olderCursor;
  const pageFailed = !!pageRequest && page.status === 'error' && !page.isFetching;
  const loadOlder = useCallback(() => {
    if (!next || requested.current) return;
    requested.current = next;
    setPageRequest(next);
  }, [next]);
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
    const ids = read.map(({ id }) => id);
    const listed = new Set(ids);
    const previous = confirmed.current;
    const restart =
      previousHead.current.length > 0 && !previousHead.current.some((id) => listed.has(id));
    if (restart) {
      // A whole head window changed while the exchange was away. Page again from
      // the new snapshot; retaining an old prefix would silently leave a gap.
      requested.current = undefined;
      setPageRequest(undefined);
      setOlderCursor(undefined);
      confirmed.current = new Set();
    }
    previousHead.current = ids;
    for (const id of ids) confirmed.current.add(id);
    setMessages((current) =>
      mergeExchangeHead(restart ? current.filter((row) => !previous.has(row.id)) : current, read),
    );
  }, [read]);
  useEffect(() => {
    const earlier = page.value?.messages;
    if (!pageRequest || requested.current !== pageRequest || !earlier) return;
    requested.current = undefined;
    for (const row of earlier) confirmed.current.add(row.id);
    setMessages((current) => {
      const seen = new Set(current.map(({ id }) => id));
      return [...earlier.filter(({ id }) => !seen.has(id)), ...current];
    });
    setOlderCursor(
      page.value?.nextCursor === pageRequest ? null : (page.value?.nextCursor ?? null),
    );
    setPageRequest(undefined);
  }, [pageRequest, page.value]);
  useRoomEvents(conversationId, ledger, setMessages, undefined, chainId);
  useRealtimeEvent('room', (frame) => {
    const event = frame.data as RoomEvent;
    if (
      event.conversationId !== conversationId ||
      (chainId !== undefined && event.chainId !== chainId)
    )
      return;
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
    <GemieExchangeTranscript
      conversationId={conversationId}
      participants={participants}
      title={data?.title}
      messages={messages}
      onBack={onBack}
      onOpenDirectChat={onOpenDirectChat}
      loading={loading}
      history={{
        messages: [],
        before: next ?? undefined,
        loading: !!pageRequest && !pageFailed,
        ...(next && !pageFailed ? { loadMore: loadOlder } : {}),
      }}
      onRetryHistory={pageFailed ? () => void page.refresh() : undefined}
      onRetry={failed ? () => void refresh() : undefined}
    />
  );
}

interface GemieExchangeTranscriptProps {
  conversationId: string;
  participants?: GemieChatParticipants | null;
  title?: string;
  messages: Message[];
  onBack: () => void;
  onOpenDirectChat?: GemieRuntimeHost['openDirectChat'];
  loading?: boolean;
  onRetry?: () => void;
  history?: GemieThreadProps['history'];
  onRetryHistory?: () => void;
  testID?: string;
}

/** The read-only exchange, with data and updates supplied by its host. */
export function GemieExchangeTranscript({
  conversationId,
  participants,
  title,
  messages,
  onBack,
  onOpenDirectChat,
  loading = false,
  onRetry,
  history,
  onRetryHistory,
  testID = 'gemie-conversation',
}: GemieExchangeTranscriptProps) {
  const styles = useStyles();
  const { t, back } = useLabels();
  const threadRef = useRef<AiChatThreadHandle | null>(null);
  const selection = useMessageSelection(conversationId, messages);

  return (
    <MessageSelectionContext.Provider value={selection}>
      <AgentAvatarProvider>
        <View style={styles.screen} testID={testID}>
          <TopToolbarInset>
            {selection.parts.size ? (
              <MessageSelectionTopToolbar selection={selection} />
            ) : (
              <TopToolbar
                {...gemieParticipantsTitle(participants, {
                  title:
                    title?.trim() ||
                    (!participants || participants.leadPending
                      ? t('chat.betweenGemiesTitle')
                      : undefined),
                })}
                onBack={onBack}
                backLabel={back}
                sticky={false}
                safeArea={false}
              />
            )}
          </TopToolbarInset>
          <Text style={styles.footnote}>{t('chat.betweenGemiesNotice')}</Text>
          {onRetryHistory ? <Button onPress={onRetryHistory}>{t('chat.retry')}</Button> : null}
          {onRetry !== undefined ? (
            <View style={styles.failure} testID="gemie-conversation-error">
              <Text accessibilityRole="alert">{t('chat.betweenGemiesLoadFailed')}</Text>
              <Button onPress={onRetry}>{t('chat.retry')}</Button>
            </View>
          ) : (
            <BubblesProvider value>
              <ExchangeThread
                history={history}
                messages={messages}
                conversationId={conversationId}
                isLoading={false}
                conversationLoading={loading}
                threadRef={threadRef}
                onOpenDirectChat={onOpenDirectChat}
                readOnly
              />
            </BubblesProvider>
          )}
        </View>
      </AgentAvatarProvider>
    </MessageSelectionContext.Provider>
  );
}

const useStyles = createTokenStyles((t) => ({
  screen: { flexGrow: 1, flexShrink: 1, flexBasis: '0%' },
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
