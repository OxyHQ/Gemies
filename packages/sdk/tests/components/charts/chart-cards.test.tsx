import type React from 'react';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Whose chart cards the conversation draws with: the host's (`chartCards`, which
 * `@gemies/sdk/ask/lean` needs), else the entry's default (Bloom's, which every other entry brings
 * with `default-chart-cards`), else none — a quote then says its price in words and a generated
 * chart is not drawn. This suite starts with no default, as `@gemies/sdk/ask/lean` does.
 */

const { hosts } = vi.hoisted(() => ({
  hosts: async (...names: string[]) => {
    const ReactModule = await import('react');
    return Object.fromEntries(
      names.map((name) => [
        name,
        ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
          ReactModule.createElement(name, props, children as React.ReactNode),
      ]),
    );
  },
}));

vi.mock('@oxy.so/services/ui/client', () => ({ useOxy: () => ({}), useAuth: () => ({}) }));
vi.mock('react-native', async () => ({
  ...(await hosts('View')),
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({ t: (key: string) => key, locale: 'en-US' }),
}));
vi.mock('@oxy.so/bloom/ai-chat', async () => hosts('AiChatMessageLine'));
vi.mock('@oxy.so/bloom/badge', async () => hosts('Badge'));
vi.mock('@oxy.so/bloom/card', async () => hosts('Card', 'CardBody', 'CardHeader'));
vi.mock('@oxy.so/bloom/icon-circle', async () => hosts('IconCircle'));
vi.mock('@oxy.so/bloom/item', async () => hosts('Item'));
vi.mock('@oxy.so/bloom/segmented-control', async () =>
  hosts('SegmentedControl', 'SegmentedControlItem', 'SegmentedControlItemText'),
);
vi.mock('@oxy.so/bloom/typography', async () => hosts('Text', 'Muted'));
vi.mock('@oxy.so/bloom/icons/RiArrowRightSLine', () => ({ RiArrowRightSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCalendarScheduleLine', () => ({
  RiCalendarScheduleLine: () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiCloudLine', () => ({ RiCloudLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiDropLine', () => ({ RiDropLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSnowflakeLine', () => ({ RiSnowflakeLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSunFoggyLine', () => ({ RiSunFoggyLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSunLine', () => ({ RiSunLine: () => null }));
vi.mock('@oxy.so/bloom/chart-cards/line', async () => ({
  LineChartCard: (await hosts('BloomLineChartCard')).BloomLineChartCard,
}));
vi.mock('@oxy.so/bloom/chart-cards/bar-list', async () => ({
  BarListCard: (await hosts('BloomBarListCard')).BloomBarListCard,
}));

import { ChartRenderer } from '../../../src/components/canvas/ChartRenderer';
import {
  type GemieChartCards,
  GemieChartCardsProvider,
  useChartCards,
} from '../../../src/components/charts/chart-cards';
import { ToolResultCard } from '../../../src/components/thread/ToolResultCard';
import { GemieRuntimeProvider } from '../../../src/runtime/config';
import type { ToolCard } from '../../../src/runtime/model';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function render(element: React.ReactElement, cards?: GemieChartCards) {
  const tree = <GemieRuntimeProvider>{element}</GemieRuntimeProvider>;
  act(() => {
    renderer = create(
      cards === undefined ? (
        tree
      ) : (
        <GemieChartCardsProvider value={cards}>{tree}</GemieChartCardsProvider>
      ),
    );
  });
  return (renderer as unknown as ReactTestRenderer).root;
}

const named = (root: ReturnType<typeof render>, name: string) =>
  root.findAll((node) => (node.type as unknown) === name);

const hostCards = {
  LineChartCard: ((props: Record<string, unknown>) =>
    createElement('HostLineChartCard', props)) as never,
  BarListCard: ((props: Record<string, unknown>) =>
    createElement('HostBarListCard', props)) as never,
} satisfies GemieChartCards;

const line = (
  <ChartRenderer
    title="Visits"
    data={{
      chartType: 'line',
      labels: ['Mon', 'Tue'],
      datasets: [{ label: 'Visits', values: [3, 5] }],
    }}
  />
);
const bars = (
  <ChartRenderer
    data={{ chartType: 'bar', labels: ['A', 'B'], datasets: [{ label: 'Split', values: [1, 3] }] }}
  />
);
const run = (...prices: number[]) =>
  prices.map((price, i) => [1_700_000_000_000 + i * 86_400_000, price] as [number, number]);
const quote: ToolCard = {
  type: 'market',
  data: {
    id: 'bitcoin',
    name: 'Bitcoin',
    symbol: 'BTC',
    currency: 'usd',
    price: 110,
    series: { '1M': run(50, 100) },
  } as never,
};

describe('with no default and no cards of the host’s (ask/lean, misconfigured)', () => {
  it('draws no generated chart', () => {
    const root = render(line);
    expect(named(root, 'BloomLineChartCard')).toHaveLength(0);
    expect(named(root, 'HostLineChartCard')).toHaveLength(0);
  });

  it('says a quote’s price in words', () => {
    const root = render(<ToolResultCard card={quote} />);
    expect(named(root, 'BloomLineChartCard')).toHaveLength(0);
    const words = named(root, 'Text').map((node) => node.props.children);
    expect(words.join(' ')).toContain('110');
  });
});

describe('with the host’s cards (ask/lean)', () => {
  it('draws a generated chart on them', () => {
    const root = render(line, hostCards);
    expect(named(root, 'HostLineChartCard')).toHaveLength(1);
    expect(named(render(bars, hostCards), 'HostBarListCard')).toHaveLength(1);
  });

  it('draws a quote’s line on them', () => {
    const root = render(<ToolResultCard card={quote} />, hostCards);
    expect(named(root, 'HostLineChartCard')).toHaveLength(1);
  });
});

describe('with the entry’s default (every other entry)', () => {
  it('draws on Bloom’s cards, and the host’s still win', async () => {
    await import('../../../src/components/charts/default-chart-cards');
    let seen: GemieChartCards | null = null;
    function Probe() {
      seen = useChartCards();
      return null;
    }
    render(<Probe />);
    expect(seen).not.toBeNull();
    expect(named(render(line), 'BloomLineChartCard')).toHaveLength(1);
    expect(named(render(line, hostCards), 'HostLineChartCard')).toHaveLength(1);
    expect(named(render(line, hostCards), 'BloomLineChartCard')).toHaveLength(0);
  });
});
