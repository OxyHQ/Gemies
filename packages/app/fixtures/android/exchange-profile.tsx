/** Dedicated offline Android benchmark entry. Production routing never imports this file. */
import { BloomProvider } from '@oxy.so/bloom/provider';
import type { AiChatThreadHandle } from '@oxy.so/bloom/ai-chat';
import { OxyProvider } from '@oxy.so/services/ui/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerRootComponent } from 'expo';
import { useRef, useState } from 'react';
import { Button, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BubblesProvider } from '../../../sdk/src/lib/bubbles';
import { GemieRuntimeProvider } from '../../../sdk/src/runtime/config';
import type { Message } from '../../../sdk/src/runtime/types';
import { ExchangeThread } from '../../../sdk/src/components/thread/ExchangeThread';
import { GemieThread } from '../../../sdk/src/components/thread/GemieThread';
import {
  GemieExchangeFrame,
  GemieExchangeTranscript,
} from '../../../sdk/src/components/GemieBetweenGemies';
import { useMessageSelection } from '../../../sdk/src/components/thread/MessageSelection';
import { MessageSelectionContext } from '../../../sdk/src/components/thread/message-selection-context';

const author = {
  id: 'profile-mira',
  name: 'Mira',
  character: { preset: 'blue_beret', accessory: 'none', color: 'orchid' },
};
const second = {
  ...author,
  id: 'profile-pepe',
  name: 'Pepe',
  character: { ...author.character, color: 'violet' },
};
const messages: Message[] = Array.from({ length: 1000 }, (_, index) => ({
  id: `local-${index}`,
  role: 'assistant',
  agentInfo: Math.floor(index / 2) % 2 ? second : author,
  createdAt: new Date(Date.UTC(2026, 0, 10, 12, 0) + index * 1000).toISOString(),
  content:
    index === 999
      ? 'The final local message is visible.'
      : index === 998
        ? 'https://example.org/release-notes'
        : `Message ${index}. The notes from our last meeting are ready to read.`,
}));
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const offline = 'http://127.0.0.1:1';
type Renderer = 'Fabric' | 'Compose' | 'Exchange';

function History({ renderer, id }: { renderer: Renderer; id: number }) {
  const ref = useRef<AiChatThreadHandle | null>(null);
  const conversationId = `profile-local-${id}`;
  const selection = useMessageSelection(conversationId, messages);
  const [author, setAuthor] = useState('');
  const [pageStart, setPageStart] = useState(998);
  if (renderer === 'Exchange') {
    return (
      <GemieExchangeFrame>
        <Text>Loaded {messages.length - pageStart} local messages</Text>
        {author ? <Text>Local author {author}</Text> : null}
        <GemieExchangeTranscript
          title="Local gemies"
          conversationId={conversationId}
          onBack={() => undefined}
          onOpenDirectChat={({ id }) => setAuthor(id)}
          messages={messages.slice(pageStart)}
          history={{
            messages: [],
            loading: false,
            ...(pageStart
              ? {
                  before: String(pageStart),
                  loadMore: () => setPageStart((value) => Math.max(0, value - 50)),
                }
              : {}),
          }}
        />
      </GemieExchangeFrame>
    );
  }
  const Thread = renderer === 'Fabric' ? GemieThread : ExchangeThread;
  return (
    <MessageSelectionContext.Provider value={selection}>
      {author ? <Text>Local author {author}</Text> : null}
      {selection.parts.size ? <Text>Selected {selection.parts.size} messages</Text> : null}
      <BubblesProvider value>
        <Thread
          threadRef={ref}
          messages={messages}
          conversationId={conversationId}
          isLoading={false}
          onOpenDirectChat={({ id }) => setAuthor(id)}
          readOnly
        />
      </BubblesProvider>
    </MessageSelectionContext.Provider>
  );
}

function Trial() {
  const [trial, setTrial] = useState<{ renderer: Renderer; id: number } | null>(null);
  const sequence = useRef(0);
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', marginTop: 12 }}>
        {(['Fabric', 'Compose', 'Exchange'] as const).map((name) => (
          <Button
            key={name}
            title={name}
            onPress={() => setTrial({ renderer: name, id: ++sequence.current })}
          />
        ))}
        <Button title="Close history" onPress={() => setTrial(null)} />
      </View>
      {trial ? <History key={trial.id} {...trial} /> : <Text>Ready for trial</Text>}
    </SafeAreaView>
  );
}
function Profile() {
  return (
    <BloomProvider defaultColorPreset="gemies" defaultMode="light">
      <QueryClientProvider client={queryClient}>
        <OxyProvider baseURL={offline} clientId="viewport-test">
          <GemieRuntimeProvider apiUrl={offline}>
            <Trial />
          </GemieRuntimeProvider>
        </OxyProvider>
      </QueryClientProvider>
    </BloomProvider>
  );
}
registerRootComponent(Profile);
