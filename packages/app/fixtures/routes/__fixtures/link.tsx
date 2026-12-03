import { MessageBubble } from '@oxy.so/bloom/message-bubble';
import { LinkPreviewMessage } from '@oxy.so/bloom/message-media';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { NativeModules, ScrollView, Text, View } from 'react-native';
import { CompiledChatLinkCard } from '../../../../sdk/src/components/thread/CompiledChatLinkCard';

export default function LinkCheck() {
  const { renderer, layout, narrow, cover, direction } =
    useLocalSearchParams<Record<string, string>>();
  const supported =
    NativeModules.GemieChatAttachments?.linkVersion === 1 &&
    NativeModules.BloomIslands?.hostContentSlotsVersion === 1;
  const [opens, open] = useState(0);
  const [holds, hold] = useState(0);
  const Card = renderer === 'fabric' ? LinkPreviewMessage : CompiledChatLinkCard;
  const tone = direction === 'outgoing' ? 'outgoing' : 'incoming';
  return (
    <ScrollView contentContainerStyle={{ padding: 12 }}>
      <Text testID="link-renderer">{renderer === 'fabric' || !supported ? 'fabric' : 'swift'}</Text>
      <Text testID="link-receipts">
        {opens} opens, {holds} holds
      </Text>
      <View style={{ width: narrow === '1' ? 185 : 300 }}>
        <MessageBubble
          direction={tone}
          mediaFit="inset"
          onLongPress={() => hold((value) => value + 1)}
          media={
            <Card
              url="https://example.invalid/bloom"
              siteName="Bloom"
              title="Components and colors"
              description="An example of a link preview in a conversation."
              image={
                cover === 'none' ? undefined : require('../../../assets/images/gemies-welcome.webp')
              }
              layout={layout === 'inline' ? 'inline' : 'large'}
              width={narrow === '1' ? 165 : 265}
              tone={tone}
              testID="link-card"
              onPress={() => open((value) => value + 1)}
            />
          }
        />
      </View>
    </ScrollView>
  );
}
