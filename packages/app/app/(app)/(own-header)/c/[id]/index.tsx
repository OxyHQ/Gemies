import { groupMembersOf } from '@/features/agents/model/group-members';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { ConversationScreen } from '@/features/chat/ui/conversation-screen';
import { useTranslation } from '@/shared/i18n/use-translation';
import { GemieBetweenGemies } from '@gemies/sdk';
import { useConversation } from '@gemies/sdk/runtime';
import { Button } from '@oxy.so/bloom/button';
import { PageHeader } from '@oxy.so/bloom/page-header';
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
  const { isAuthenticated, isAuthResolved } = useAuth();
  const { t } = useTranslation();
  // A group conversation has no lead: its members, read from the conversation and the person's
  // own agents, are what the chat draws. The chat waits for them (its skeleton) rather than
  // greeting as Alia for a moment.
  const { value: conversation, status, isFetching, refresh } = useConversation(id);
  const { value: agents } = useMyAgents();
  const memberIds = conversation?.memberAgentIds;
  const group = useMemo(() => groupMembersOf(memberIds, agents), [memberIds, agents]);
  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(app)');
  }, [router]);

  // Wait for the kind before mounting a composer on a deep link.
  if (conversation === undefined && (!isAuthResolved || isAuthenticated)) {
    return (
      <View style={styles.surface}>
        <PageHeader onBack={back} backLabel={t('common.back')} />
        {status === 'error' && !isFetching ? (
          <View style={styles.failure}>
            <Text accessibilityRole="alert">{t('chat.betweenGemiesLoadFailed')}</Text>
            <Button onPress={() => void refresh()}>{t('chat.retry')}</Button>
          </View>
        ) : (
          <Skeleton.Region style={styles.skeleton}>
            <Skeleton.Box width="56%" height={28} borderRadius={14} />
            <Skeleton.Box width="76%" height={28} borderRadius={14} />
            <Skeleton.Box width="44%" height={28} borderRadius={14} />
          </Skeleton.Region>
        )}
      </View>
    );
  }

  // A conversation between the person's gemies (ADR 0042) is theirs: the person reads it, live,
  // and never writes in it, so it opens with no composer.
  if (conversation?.kind === 'gemies') {
    return (
      <View style={styles.surface}>
        <GemieBetweenGemies conversationId={id} onBack={back} />
      </View>
    );
  }

  return (
    <ConversationScreen
      conversationId={id}
      agentId={agentId}
      group={group}
      loading={group === undefined && (memberIds?.length ?? 0) > 0}
    />
  );
};

export default ChatConversationPage;

const useStyles = createTokenStyles((t) => ({
  surface: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', backgroundColor: t.background },
  skeleton: { flex: 1, padding: 16, gap: 16 },
  failure: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 16,
  },
}));
