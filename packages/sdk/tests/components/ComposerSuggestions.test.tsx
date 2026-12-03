import type React from 'react';
import TestRenderer, { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return {
    ...(await import('../support/style-stubs')).reactNativeStyles,
    View: host('View'),
  };
});
vi.mock('@oxy.so/bloom/list', async () => {
  const ReactModule = await import('react');
  return {
    ListItem: ({ title, ...props }: Record<string, React.ReactNode>) =>
      ReactModule.createElement('ListItem', props, title),
  };
});
vi.mock('@oxy.so/bloom/typography', async () => {
  const ReactModule = await import('react');
  return {
    Text: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement('Text', props, children),
  };
});

import { ComposerSuggestions } from '../../src/components/ComposerSuggestions';
import { composerCompletions } from '../../src/lib/suggestions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: TestRenderer.ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer !== null) act(() => renderer?.unmount());
  renderer = null;
});
const all = (r: TestRenderer.ReactTestRenderer, name: string): ReactTestInstance[] =>
  r.root.findAll((node) => node.type === name);

describe('ComposerSuggestions', () => {
  it('draws one row per completion, the typed part highlighted, the keyboard row highlighted', () => {
    const onPick = vi.fn();
    const rows = composerCompletions('lis', [], [{ id: 'm1', text: 'Trip to Lisbon' }]);
    act(() => {
      renderer = TestRenderer.create(
        <ComposerSuggestions completions={rows} selected={0} onPick={onPick} />,
      );
    });
    const r = renderer as TestRenderer.ReactTestRenderer;
    const [item] = all(r, 'ListItem');
    expect(item?.props.density).toBe('compact');
    expect(item?.props.active).toBe(true);
    expect(item?.props.label).toBe('Trip to Lisbon');
    // The typed part: medium, in the theme's primary.
    const highlight = all(r, 'Text').find((node) => node.props.style?.fontWeight === 500);
    expect(highlight?.props.children).toBe('Lis');
    act(() => item?.props.onPress());
    expect(onPick).toHaveBeenCalledWith(rows[0]?.suggestion);
  });

  it('keeps new-chat starters compact and gives long suggestions a single line', () => {
    const longStarter = {
      id: 'starter',
      text: 'Help me organize a complete set of notes from a long project meeting',
    };
    const welcome = composerCompletions(
      '',
      [longStarter, { id: 'second', text: 'Plan my week' }],
      [],
    );
    act(() => {
      renderer = TestRenderer.create(
        <ComposerSuggestions completions={welcome} selected={-1} onPick={vi.fn()} />,
      );
    });
    const r = renderer as TestRenderer.ReactTestRenderer;
    const items = all(r, 'ListItem');
    expect(items.map((item) => [item.props.density, item.props.active])).toEqual([
      ['compact', false],
      ['compact', false],
    ]);
    expect(items[0]?.props.label).toBe(longStarter.text);
    expect(all(r, 'Text').filter((node) => node.props.numberOfLines === 1)).toHaveLength(2);
  });

  it('draws nothing without completions', () => {
    act(() => {
      renderer = TestRenderer.create(
        <ComposerSuggestions completions={[]} selected={-1} onPick={vi.fn()} />,
      );
    });
    expect((renderer as TestRenderer.ReactTestRenderer).toJSON()).toBeNull();
  });
});
