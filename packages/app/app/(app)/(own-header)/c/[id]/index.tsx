import { conversationDestination } from '@/shared/routing/ConversationDestination.bloom';
import { groupMembersOf } from '@/features/agents/model/group-members';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { ConversationScreen } from '@/features/chat/ui/conversation-screen';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useScreenOnShow } from '@/shared/platform/use-screen-on-show';
import { ShellPageHeader } from '@/shared/ui/page-chrome';
import { GemieBetweenGemies, GemieExchangeFrame, gemieParticipantsTitle } from '@gemies/sdk';
import { useConversation } from '@gemies/sdk/runtime';
import { Button } from '@oxy.so/bloom/button';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { Text } from '@oxy.so/bloom/typography';
import { useAuth } from '@oxy.so/services/ui/client';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { View } from 'react-native';
import { createTokenStyles } from '@oxy.so/bloom/theme';

const ChatConversationPage = () => {
  const styles = useStyles();
  const { id, agentId } = useLocalSearchParams<{ id: string; agentId?: string }>();
  const router = useRouter();
  const isFocused = useScreenOnShow();
  const { isAuthenticated, isAuthResolved } = useAuth();
  const { t } = useTranslation();
  // A group conversation has no lead: its members, read from the conversation and the person's
  // own agents, are what the chat draws. The chat waits for them (its skeleton) rather than
  // greeting as Alia for a moment.
  const { value: conversation, status, isFetching, refresh } = useConversation(id);
  const destination = conversationDestination(conversation, !isAuthResolved || isAuthenticated);
  const agents = useMyAgents(destination === 'group');
  const memberIds = destination === 'group' ? conversation?.memberAgentIds : undefined;
  const group = useMemo(() => groupMembersOf(memberIds, agents.value), [memberIds, agents.value]);
  const waitingForGroup = destination === 'group' && group === undefined;
  const read = waitingForGroup ? agents : { status, isFetching, refresh };
  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(app)');
  }, [router]);

  // Wait for the kind before mounting a composer on a deep link.
  if (waitingForGroup || destination === 'loading') {
    return (
      <GemieExchangeFrame isFocused={isFocused}>
        <ShellPageHeader
          {...gemieParticipantsTitle(undefined, { title: conversation?.title })}
          navigationButton="back"
          onBack={back}
        />
        {read.status === 'error' && !read.isFetching ? (
          <View style={styles.failure}>
            <Text accessibilityRole="alert">{t('chat.betweenGemiesLoadFailed')}</Text>
            <Button onPress={() => void read.refresh()}>{t('chat.retry')}</Button>
          </View>
        ) : (
          <Skeleton.Region style={styles.skeleton}>
            <Skeleton.Box width="56%" height={28} borderRadius={14} />
            <Skeleton.Box width="76%" height={28} borderRadius={14} />
            <Skeleton.Box width="44%" height={28} borderRadius={14} />
          </Skeleton.Region>
        )}
      </GemieExchangeFrame>
    );
  }

  // A conversation between the person's gemies (ADR 0042) is theirs: the person reads it, live,
  // and never writes in it, so it opens with no composer.
  if (destination === 'exchange') {
    return (
      <GemieExchangeFrame isFocused={isFocused}>
        <GemieBetweenGemies conversationId={id} onBack={back} surface={false} />
      </GemieExchangeFrame>
    );
  }

  return (
    <ConversationScreen
      conversationId={id}
      agentId={
        destination === 'group'
          ? undefined
          : conversation?.agentId === null
            ? undefined
            : (conversation?.agentId ?? agentId)
      }
      group={group}
    />
  );
};

export default ChatConversationPage;

const useStyles = createTokenStyles(() => ({
  skeleton: { flex: 1, padding: 16, gap: 16 },
  failure: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 16,
  },
}));
