import { MessageBubble } from '@oxy.so/bloom/message-bubble';
import { LinkPreviewMessage } from '@oxy.so/bloom/message-media';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { NativeModules, ScrollView, Text, View } from 'react-native';
import { CompiledChatLinkCard } from '../../../../sdk/src/components/thread/CompiledChatLinkCard';

export default function LinkCheck() {
  const { renderer, layout, narrow, cover, direction, frames } =
    useLocalSearchParams<Record<string, string>>();
  const supported =
    NativeModules.GemieChatAttachments?.linkVersion === 1 &&
    NativeModules.BloomIslands?.hostContentSlotsVersion === 1 &&
    NativeModules.BloomIslands?.intrinsicHeightVersion === 1;
  const [opens, open] = useState(0);
  const [holds, hold] = useState(0);
  const Card = renderer === 'fabric' ? LinkPreviewMessage : CompiledChatLinkCard;
  const tone = direction === 'outgoing' ? 'outgoing' : 'incoming';
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    if (!frames) return;
    // Mount after the navigation transition so the recording sees the card's own first frame.
    const mount = setTimeout(() => setPhase(1), 900);
    const settle = setTimeout(() => setPhase(2), 1500);
    return () => {
      clearTimeout(mount);
      clearTimeout(settle);
    };
  }, [frames]);
  const marker = (color: string) => <View style={{ height: 6, backgroundColor: color }} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingTop: frames ? 152 : 12 }}>
      <Text testID="link-renderer">{renderer === 'fabric' || !supported ? 'fabric' : 'swift'}</Text>
      <Text testID="link-receipts">
        {opens} opens, {holds} holds
      </Text>
      {(!frames || (phase > 0 && (renderer !== 'swift' || supported))) && (
        <>
          {frames && marker('#ff0044')}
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
                    cover === 'none'
                      ? undefined
                      : require('../../../assets/images/gemies-welcome.webp')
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
          {frames === 'calibration' && phase === 2 && <View style={{ height: 56 }} />}
          {frames && marker('#00ddff')}
          {frames && <Text>{phase === 2 ? 'Settled' : 'Measuring'}</Text>}
        </>
      )}
    </ScrollView>
  );
}
