import { MessageBubble } from '@oxy.so/bloom/message-bubble';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ChatContactFallback } from '../../../../sdk/src/components/thread/ChatContactFallback';
import { CompiledChatContactCard } from '../../../../sdk/src/components/thread/CompiledChatContactCard';

export default function ContactCheck() {
  const { renderer, actions, narrow } = useLocalSearchParams<{
    renderer?: string;
    actions?: string;
    narrow?: string;
  }>();
  const Card = renderer === 'fabric' ? ChatContactFallback : CompiledChatContactCard;
  const [calls, call] = useState(0),
    [emails, email] = useState(0),
    [holds, hold] = useState(0);
  return (
    <ScrollView contentContainerStyle={{ alignItems: 'center', paddingVertical: 72, gap: 16 }}>
      <Text testID="contact-receipts">
        {calls} calls, {emails} emails, {holds} holds
      </Text>
      <View style={{ width: narrow === '1' ? 190 : 300 }}>
        <MessageBubble
          direction="incoming"
          mediaFit="inset"
          onLongPress={() => hold((n) => n + 1)}
          media={
            <Card
              name="Ana Gómez"
              detail="ana@example.invalid"
              accessibilityLabel="Contact Ana Gómez"
              callLabel="Call"
              emailLabel="Email"
              tone="incoming"
              onCall={
                actions === 'email' || actions === 'none' ? undefined : () => call((n) => n + 1)
              }
              onEmail={
                actions === 'call' || actions === 'none' ? undefined : () => email((n) => n + 1)
              }
            />
          }
        />
      </View>
    </ScrollView>
  );
}
