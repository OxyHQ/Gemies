import { useMessageSelectionContext } from './message-selection-context';
import { useEntities } from '@oxy.so/bloom-data';
import { AiChatMessageLine } from '@oxy.so/bloom/ai-chat';
import { AvatarGroup } from '@oxy.so/bloom/avatar-group';
import { TypingDots } from '@oxy.so/bloom/chat-indicators';
import { RiArrowRightSLine } from '@oxy.so/bloom/icons/RiArrowRightSLine';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useOpenGemieConversation } from '../../lib/gemie-conversation-opener';
import { useLabels } from '../../lib/labels';
import { agentCharacterOf } from '../../lib/participants';
import { useRealtimeEvent } from '../../realtime/react';
import { useGemieExchange } from '../../runtime/conversations';
import { gemieExchange, gemieExchangeKey } from '../../runtime/data/conversations';
import {
  type GemieConversationCall,
  type GemieConversationLive,
  foldGemieConversationEvent,
} from '../../runtime/gemie-conversations';
import type { RoomEvent } from '../../runtime/room-events';
import type { Message } from '../../runtime/types';

type Member = NonNullable<Message['agentInfo']>;

export function GemieConversationLink({
  members,
  count,
  onPress,
  activeLabel,
  talking,
  expanded,
}: {
  members: readonly Member[];
  count?: number;
  onPress: () => void;
  activeLabel?: string;
  talking?: boolean;
  expanded?: boolean;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const selecting = !!useMessageSelectionContext()?.parts.size;
  const names = members.map((member) => member.name).join(', ');
  const partner =
    members.length > 1 ? t('chat.gemiesPartnerCount', { count: members.length }) : names;
  const caption =
    count === undefined ? t('chat.gemiesOpen') : t('chat.gemiesMessageCount', { count });
  const label = partner ? t('chat.gemiesExchangeWith', { caption, partner }) : caption;
  return (
    <AiChatMessageLine block>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, members.length > 1 && names, activeLabel]
          .filter(Boolean)
          .join('. ')}
        accessibilityState={expanded === undefined ? undefined : { expanded }}
        disabled={selecting}
        onPress={onPress}
        style={({ pressed }) => [styles.exchange, pressed && styles.pressed]}
        testID="gemie-conversation-link"
      >
        {members.length > 0 ? (
          <View pointerEvents="none" aria-hidden>
            <AvatarGroup
              layout="conversation"
              size={24}
              items={members.map((member) => ({
                id: member.id,
                name: member.name,
                kind: 'bot' as const,
                character: agentCharacterOf(member),
              }))}
            />
          </View>
        ) : null}
        <Text style={styles.detail}>{label}</Text>
        {talking ? (
          <TypingDots />
        ) : (
          <View style={expanded ? styles.expanded : undefined}>
            <RiArrowRightSLine size="sm" />
          </View>
        )}
      </Pressable>
    </AiChatMessageLine>
  );
}

/** One read per exchange, shared by the link and the total for its parent turn. */
export function GemieConversationCard({
  call,
  visible = true,
}: {
  call: GemieConversationCall;
  visible?: boolean;
}) {
  const { t } = useLabels();
  const open = useOpenGemieConversation();
  const { conversationId, chainId, from, to } = call;
  const { value: summary, refresh } = useGemieExchange(
    open === null || conversationId === null ? undefined : conversationId,
    chainId ?? undefined,
    true,
  );
  const [live, setLive] = useState<GemieConversationLive>({ talking: false, speaking: null });
  useRealtimeEvent('room', (frame) => {
    if (open === null || conversationId === null) return;
    const event = frame.data as RoomEvent;
    if (event.conversationId !== conversationId || (chainId !== null && event.chainId !== chainId))
      return;
    setLive((current) => foldGemieConversationEvent(current, event, conversationId, chainId));
    if (event.event === 'alia.agent_end' || event.event === 'group.idle') void refresh();
  });
  if (!visible || conversationId === null || call.error !== null || open === null) return null;
  return (
    <GemieConversationLink
      members={to ? [to] : (summary?.members ?? []).filter((member) => member.id !== from?.id)}
      count={summary?.messageCount}
      activeLabel={live.speaking ? t('chat.gemieWriting', { name: live.speaking.name }) : undefined}
      talking={live.talking}
      onPress={() => open({ conversationId, ...(chainId === null ? {} : { chainId }) })}
    />
  );
}

/** Several delegations in a single turn can be inspected independently. */
export function GemieConversationGroup({
  calls,
}: {
  calls: readonly (GemieConversationCall & { conversationId: string })[];
}) {
  const open = useOpenGemieConversation();
  const [expanded, setExpanded] = useState(false);
  const keys = calls.map((call) =>
    gemieExchangeKey(call.conversationId, call.chainId ?? undefined, true),
  );
  const summaries = useEntities(gemieExchange.entity, keys);
  if (open === null) return null;
  const members = new Map<string, Member>();
  let total: number | undefined = 0;
  calls.forEach((call, index) => {
    const summary = summaries[index]?.value;
    const partners = call.to
      ? [call.to]
      : (summary?.members ?? []).filter((member) => member.id !== call.from?.id);
    for (const partner of partners) members.set(partner.id, partner);
    total =
      total === undefined || summary?.messageCount === undefined
        ? undefined
        : total + summary.messageCount;
  });
  return (
    <>
      <GemieConversationLink
        members={[...members.values()]}
        count={total}
        expanded={expanded}
        onPress={() => setExpanded((shown) => !shown)}
      />
      {calls.map((call, index) => (
        <GemieConversationCard key={keys[index]} call={call} visible={expanded} />
      ))}
    </>
  );
}

const useStyles = createTokenStyles((t) => ({
  exchange: {
    alignSelf: 'center',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pressed: { backgroundColor: t.popover },
  detail: { color: t.mutedForeground, fontSize: 13, flexShrink: 1, minWidth: 0 },
  expanded: { transform: [{ rotate: '90deg' }] },
}));
