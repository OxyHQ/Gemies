import { MessageBubble } from '@oxy.so/bloom/message-bubble';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ChatPollFallback } from '../../../../sdk/src/components/thread/ChatPollFallback';
import { CompiledChatPollCard } from '../../../../sdk/src/components/thread/CompiledChatPollCard';

export default function PollCheck() {
  const { renderer, narrow } = useLocalSearchParams<{ renderer?: string; narrow?: string }>();
  const Card = renderer === 'fabric' ? ChatPollFallback : CompiledChatPollCard;
  const [voted, vote] = useState<string | null>(null);
  const [nVotes, countVote] = useState(0);
  const [nHolds, countHold] = useState(0);
  return (
    <ScrollView contentContainerStyle={{ alignItems: 'center', paddingVertical: 80, gap: 16 }}>
      <Text testID="poll-receipts">
        {nVotes} votes, {nHolds} holds
      </Text>
      <View style={{ width: narrow === '1' ? 180 : 280 }}>
        <MessageBubble
          direction="incoming"
          mediaFit="inset"
          onLongPress={() => countHold((n) => n + 1)}
          media={
            <Card
              question="Where should we meet?"
              options={[
                { id: 'river', label: 'Riverside', votes: 2, selected: voted === 'river' },
                { id: 'sq', label: 'Town square', votes: 1, selected: voted === 'sq' },
              ]}
              tone="incoming"
              results={voted !== null}
              busy={false}
              hint="Choose one"
              undoLabel={voted !== null ? 'Remove vote' : ''}
              formatCount={(n) => `${n} votes`}
              onVote={async (id) => {
                vote(id);
                countVote((n) => n + 1);
              }}
            />
          }
        />
      </View>
    </ScrollView>
  );
}
