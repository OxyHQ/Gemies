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
import {
  type GemieConversationCall,
  type GemieConversationLive,
  foldGemieConversationEvent,
} from '../../runtime/gemie-conversations';
import type { RoomEvent } from '../../runtime/room-events';

/** Compact link from the turn that contacted another gemie to the account's read-only transcript. */
export function GemieConversationCard({ call }: { call: GemieConversationCall }) {
  const { t } = useLabels();
  const styles = useStyles();
  const open = useOpenGemieConversation();
  const { conversationId, chainId, from, to } = call;
  const { value: summary, refresh } = useGemieExchange(
    open === null || conversationId === null ? undefined : conversationId,
    chainId ?? undefined,
    true,
  );
  const [live, setLive] = useState<GemieConversationLive>({
    talking: false,
    speaking: null,
  });
  useRealtimeEvent('room', (frame) => {
    if (open === null || conversationId === null) return;
    const event = frame.data as RoomEvent;
    if (
      event.conversationId !== conversationId ||
      (chainId !== null && event.chainId !== chainId)
    ) {
      return;
    }
    setLive((current) => foldGemieConversationEvent(current, event, conversationId, chainId));
    if (event.event === 'alia.agent_end' || event.event === 'group.idle') void refresh();
  });

  if (conversationId === null || call.error !== null || open === null) return null;
  const members = from && to ? [from, to] : (summary?.members ?? []);
  const names = members.map((member) => member.name).join(' · ');
  const count = summary?.messageCount;
  const detail =
    count === undefined ? t('chat.gemiesOpen') : t('chat.gemiesMessageCount', { count });
  const title = names || t('chat.betweenGemiesTitle');
  const active = live.speaking === null ? '' : t('chat.gemieWriting', { name: live.speaking.name });

  return (
    <AiChatMessageLine block>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, detail, active].filter(Boolean).join('. ')}
        accessibilityHint={count === undefined ? undefined : t('chat.gemiesOpen')}
        onPress={() => open({ conversationId, ...(chainId === null ? {} : { chainId }) })}
        style={({ pressed }) => [styles.exchange, pressed && styles.pressed]}
        testID="gemie-conversation-link"
      >
        {members.length > 0 ? (
          <View pointerEvents="none">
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
        <Text numberOfLines={1} style={styles.names}>
          {title}
        </Text>
        <Text style={styles.detail}>{detail}</Text>
        {live.talking ? <TypingDots /> : <RiArrowRightSLine size="sm" />}
      </Pressable>
    </AiChatMessageLine>
  );
}

const useStyles = createTokenStyles((t) => ({
  exchange: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pressed: { backgroundColor: t.popover },
  names: { color: t.foreground, fontSize: 13, flexShrink: 1, minWidth: 0 },
  detail: { color: t.mutedForeground, fontSize: 12 },
}));
