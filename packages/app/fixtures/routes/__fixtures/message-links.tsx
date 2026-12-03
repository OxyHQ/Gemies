import type { LinkPreviewMessageProps } from '@oxy.so/bloom/message-media';
import { LinkPreviewMessage } from '@oxy.so/bloom/message-media';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ComponentType } from 'react';
import { ScrollView, View } from 'react-native';

const cover = require('../../../public/og-image.jpg');
const examples: LinkPreviewMessageProps[] = [
  {
    url: 'https://example.org/guide',
    siteName: 'Design notes',
    title: 'A guide to the new studio',
    description: 'A place to work together by the river.',
    image: cover,
  },
  {
    url: 'https://www.example.org/compact',
    layout: 'inline',
    title: 'Long title for narrow preview cards '.repeat(3),
    image: cover,
    description: 'A longer description that should stop at the second line. '.repeat(4),
    tone: 'outgoing',
  },
  { url: 'https://example.org/short' },
  {
    url: 'https://example.org/rtl',
    layout: 'inline',
    siteName: 'دليل',
    title: 'دليل الاستوديو',
    description: 'معلومات وتفاصيل عن الموقع.',
    image: cover,
  },
];

export default function MessageLinksFixture() {
  const { engine } = useLocalSearchParams<{ engine?: string }>();
  const [compiled, setCompiled] = useState<ComponentType<LinkPreviewMessageProps>>();
  const [opened, setOpened] = useState('');
  useEffect(() => {
    if (engine === 'original') return;
    let mounted = true;
    void import('../../link-preview-renderer').then(({ ChatLink }) => {
      if (mounted) setCompiled(() => ChatLink);
    });
    return () => {
      mounted = false;
    };
  }, [engine]);
  const Card = engine === 'original' ? LinkPreviewMessage : compiled;
  return (
    <ScrollView contentContainerStyle={{ gap: 20, padding: 16 }}>
      {Card &&
        examples.map((example, index) => (
          <View
            key={example.url}
            style={{
              width: index === 1 ? 175 : 280,
              maxWidth: '100%',
              direction: index === 3 ? 'rtl' : 'ltr',
            }}
          >
            <Card
              {...example}
              testID={`link-fixture-${index}`}
              onPress={() => setOpened(example.url)}
            />
          </View>
        ))}
      <View testID="link-activation" accessibilityLabel={opened} />
    </ScrollView>
  );
}
