import { MessageBubble } from '@oxy.so/bloom/message-bubble';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { CompiledChatLocationCard } from '../../../../sdk/src/components/thread/CompiledChatLocationCard';
import { ChatLocationFallback } from '../../../../sdk/src/components/thread/ChatLocationFallback';

export default function LocationCheck() {
  const { renderer, narrow } = useLocalSearchParams<{ renderer?: string; narrow?: string }>();
  const Card = renderer === 'fabric' ? ChatLocationFallback : CompiledChatLocationCard;
  const [opens, setOpens] = useState(0);
  const [holds, setHolds] = useState(0);
  return (
    <ScrollView contentContainerStyle={{ alignItems: 'center', paddingVertical: 80, gap: 16 }}>
      <Text testID="location-receipts">
        {opens} opens, {holds} holds
      </Text>
      <View style={{ width: narrow === '1' ? 190 : '100%' }}>
        {(['incoming', 'outgoing'] as const).map((direction) => (
          <MessageBubble
            key={direction}
            direction={direction}
            mediaFit="inset"
            onLongPress={() => setHolds((n) => n + 1)}
            media={
              <Card
                title="Riverside"
                address="Synthetic meeting place, north entrance"
                tone={direction}
                accessibilityLabel={
                  direction === 'incoming' ? 'Incoming destination' : 'Outgoing destination'
                }
                onPress={() => setOpens((n) => n + 1)}
              />
            }
          />
        ))}
      </View>
    </ScrollView>
  );
}
