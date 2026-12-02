import { forwardRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

/**
 * The sheets `@gemies/sdk/ask` and `/ask/eager` (`GemieAskSheetWithVoice`) and `/ask/text`
 * (`GemieAskSheet`) load draw the conversation's charts with Bloom's cards, as before
 * `@gemies/sdk/ask/lean`: loading either sheet module brings them, with no `chartCards` from the
 * host. That lean's sheet never reaches them is `scripts/check-entry-isolation.mjs`'s to hold.
 */

const { element } = vi.hoisted(() => ({
  element: (name: string) => async () => {
    const ReactModule = await import('react');
    return (props: Record<string, unknown>) => ReactModule.createElement(name, props);
  },
}));

// The default sheets bring Bloom's emoji bar for the bubbles (`default-reaction-picker`).
vi.mock('@oxy.so/bloom/chat-composer', () => ({ ReactionPicker: () => null }));
vi.mock('@oxy.so/services/ui/client', () => ({ useOxy: () => ({}), useAuth: () => ({}) }));
vi.mock('../../../src/components/GemieChatSheet', () => ({
  GemieChatSheet: forwardRef(function Sheet() {
    return null;
  }),
}));
vi.mock('react-native', async () => ({ View: await element('View')() }));
vi.mock('../../../src/lib/labels', () => ({
  useLabels: () => ({ t: (key: string) => key }),
}));
vi.mock('@oxy.so/bloom/chart-cards/line', async () => ({
  LineChartCard: await element('BloomLineChartCard')(),
}));
vi.mock('@oxy.so/bloom/chart-cards/bar-list', async () => ({
  BarListCard: await element('BloomBarListCard')(),
}));

import { ChartRenderer } from '../../../src/components/canvas/ChartRenderer';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function drawn(name: string) {
  let r: ReactTestRenderer | undefined;
  act(() => {
    r = create(
      <ChartRenderer
        data={{
          chartType: 'line',
          labels: ['Mon', 'Tue'],
          datasets: [{ label: 'V', values: [3, 5] }],
        }}
      />,
    );
  });
  const found = r!.root.findAll((node) => (node.type as unknown) === name).length;
  act(() => r!.unmount());
  return found;
}

describe('the default ask sheets', () => {
  it('draw a generated chart on Bloom’s card once loaded, with no cards from the host', async () => {
    expect(drawn('BloomLineChartCard')).toBe(0);
    await import('../../../src/components/GemieAskSheetWithVoice');
    expect(drawn('BloomLineChartCard')).toBe(1);
  });

  it('so does the text sheet of ask/text, which is the module that brings them', async () => {
    const sheet = await import('../../../src/components/GemieAskSheet');
    expect(sheet.GemieAskSheet).toBeDefined();
    expect(drawn('BloomLineChartCard')).toBe(1);
  });
});
