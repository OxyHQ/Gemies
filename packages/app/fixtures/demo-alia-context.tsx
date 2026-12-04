import type { SubscribeAliaSuggestions } from '@gemies/sdk/ask';
import { Avatar } from '@oxy.so/bloom/avatar';
import { Button } from '@oxy.so/bloom/button';
import { RiRefreshLine } from '@oxy.so/bloom/icons/RiRefreshLine';
import { RiRestaurantLine } from '@oxy.so/bloom/icons/RiRestaurantLine';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { Surface } from '@oxy.so/bloom/surface';
import { useTheme } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useCallback, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

export type DemoContext = 'gemies' | 'profile' | 'menu';

const scenes = {
  es: {
    profile: {
      name: 'Noa Vidal',
      detail: '@noavidal · Valencia',
      body: 'Fotógrafa de arquitectura. Última serie: la luz de los patios.',
      prompts: [
        {
          text: 'Explora su última serie',
          draft: 'Cuéntame de qué trata la última serie de fotografías de Noa Vidal.',
        },
      ],
      chunks: ['¿Le escribimos ', 'sobre sus ', 'fotos?'],
      draft:
        'Ayúdame a escribirle a Noa Vidal sobre su serie de fotografías de los patios de Valencia.',
    },
    menu: {
      name: 'Mesa de Abril',
      detail: 'Carta de temporada',
      body: 'Arroz de huerta',
      ingredients: 'Alcachofas, habas y limón confitado',
      price: '16 €',
      prompts: [
        {
          text: '¿Qué lleva el arroz?',
          draft: '¿Qué ingredientes lleva el arroz de huerta de Mesa de Abril y cómo se prepara?',
        },
      ],
      gemieName: 'Mira',
      chunks: ['¿Un vino ', 'para este ', 'arroz?'],
      draft:
        '¿Qué vino recomendarías para el arroz de huerta con alcachofas, habas y limón confitado de Mesa de Abril?',
    },
  },
  en: {
    profile: {
      name: 'Noa Vidal',
      detail: '@noavidal · Valencia',
      body: 'Architectural photographer. Latest series: the light in Valencia’s courtyards.',
      prompts: [
        {
          text: 'Explore her latest series',
          draft: 'What is Noa Vidal’s latest photography series about?',
        },
      ],
      chunks: ['Ask her ', 'about her ', 'photos?'],
      draft:
        'Help me write a message to Noa Vidal about her photography series on the courtyards of Valencia.',
    },
    menu: {
      name: 'Mesa de Abril',
      detail: 'Seasonal menu',
      body: 'Garden rice',
      ingredients: 'Artichokes, broad beans and preserved lemon',
      price: '€16',
      prompts: [
        {
          text: 'What’s in the garden rice?',
          draft: 'What goes into the garden rice at Mesa de Abril, and how is it prepared?',
        },
      ],
      gemieName: 'Mira',
      chunks: ['A wine ', 'for the ', 'garden rice?'],
      draft:
        'Which wine would you recommend with the artichoke, broad bean and preserved lemon rice at Mesa de Abril?',
    },
  },
} as const;

/** Each example publishes through the same subscription contract as a host app using a live source. */
export function useDemoContextSuggestions(spanish: boolean) {
  const examples = scenes[spanish ? 'es' : 'en'];
  const nextId = useRef(0);
  const replay = useRef<() => void>(undefined);
  const subscribe = useCallback<SubscribeAliaSuggestions>(
    (contextKey, receive) => {
      if (contextKey !== 'profile' && contextKey !== 'menu') return () => {};
      const scene = examples[contextKey];
      let timer: ReturnType<typeof setTimeout>;
      let inFlight: string | undefined;
      function play(delay: number) {
        clearTimeout(timer);
        if (inFlight) receive({ contextKey, id: inFlight, type: 'cancel' });
        const id = `${contextKey}-${++nextId.current}`;
        inFlight = id;
        let index = 0;
        function next() {
          const delta = scene.chunks[index++];
          if (delta === undefined) {
            inFlight = undefined;
            receive({ contextKey, id, type: 'done', draft: scene.draft });
            return;
          }
          receive({
            contextKey,
            id,
            type: 'delta',
            delta,
            ...('gemieName' in scene ? { gemieName: scene.gemieName } : {}),
          });
          timer = setTimeout(next, 160);
        }
        timer = setTimeout(next, delay);
      }
      const manual = () => play(120);
      replay.current = manual;
      play(1600);
      return () => {
        clearTimeout(timer);
        if (replay.current === manual) replay.current = undefined;
      };
    },
    [examples],
  );
  return { examples, subscribe, replay: () => replay.current?.() };
}

export function DemoContextPicker({
  value,
  onChange,
  onReplay,
  spanish,
}: {
  value: DemoContext;
  onChange: (value: DemoContext) => void;
  onReplay: () => void;
  spanish: boolean;
}) {
  const { colors } = useTheme();
  const section = spanish ? 'Sugerencias simuladas' : 'Simulated suggestions';
  const examples = scenes[spanish ? 'es' : 'en'];
  const scene = value === 'gemies' ? null : examples[value];
  return (
    <View style={styles.section}>
      <Text variant="caption-1-medium" style={{ color: colors.textSecondary }}>
        {section}
      </Text>
      <SegmentedControl
        type="radio"
        value={value}
        onValueChange={onChange}
        label={section}
        size="sm"
      >
        <SegmentedControlItem value="gemies">
          <SegmentedControlItemText>Gemies</SegmentedControlItemText>
        </SegmentedControlItem>
        <SegmentedControlItem value="profile">
          <SegmentedControlItemText>
            {spanish ? 'Perfil social' : 'Social profile'}
          </SegmentedControlItemText>
        </SegmentedControlItem>
        <SegmentedControlItem value="menu">
          <SegmentedControlItemText>{spanish ? 'Carta' : 'Menu'}</SegmentedControlItemText>
        </SegmentedControlItem>
      </SegmentedControl>
      {scene && (
        <Surface radius={22} style={styles.card}>
          <View style={styles.identity}>
            {value === 'profile' ? (
              <Avatar initials="NV" color="pink" size="xl" />
            ) : (
              <RiRestaurantLine width={32} height={32} fill={colors.text} />
            )}
            <View style={styles.name}>
              <Text variant="headline-semibold">{scene.name}</Text>
              <Text variant="caption-1-regular" style={{ color: colors.textSecondary }}>
                {scene.detail}
              </Text>
            </View>
          </View>
          {'price' in scene ? (
            <View style={styles.menuItem}>
              <View style={styles.name}>
                <Text variant="body-medium">{scene.body}</Text>
                <Text variant="caption-1-regular" style={{ color: colors.textSecondary }}>
                  {scene.ingredients}
                </Text>
              </View>
              <Text variant="body-medium">{scene.price}</Text>
            </View>
          ) : (
            <Text variant="body-regular">{scene.body}</Text>
          )}
          <Button
            size="sm"
            tone="neutral"
            appearance="subtle"
            leadingIcon={RiRefreshLine}
            onPress={onReplay}
            style={styles.replay}
          >
            {spanish ? 'Repetir sugerencia' : 'Replay suggestion'}
          </Button>
        </Surface>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    alignSelf: 'center',
    alignItems: 'flex-start',
    width: '100%',
    maxWidth: 364,
    paddingHorizontal: 16,
    marginTop: 24,
    gap: 8,
  },
  card: { alignSelf: 'stretch', padding: 16, gap: 16, marginTop: 4 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, gap: 2 },
  menuItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  replay: { alignSelf: 'flex-start' },
});
