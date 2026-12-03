import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { getGemiesBloomIsland } from '../../src/components/bloom-island';
import { ComposerSuggestionsSurface } from '../../src/components/ComposerSuggestionsSurface.android';

const screen = vi.hoisted(() => ({ fontScale: 1.15 }));
const registerView = vi.hoisted(() => vi.fn((name: string) => name));
const capabilities = vi.hoisted(() => ({
  composerSuggestionsVersion: 1,
  islandNames: undefined as string[] | undefined,
}));
vi.mock('react-native', () => ({
  NativeModules: { GemiesBloom: capabilities },
  UIManager: { hasViewManagerConfig: (name: string) => name === 'BloomIsland' },
  requireNativeComponent: registerView,
  useWindowDimensions: () => screen,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('@oxy.so/bloom/theme', () => ({
  useTheme: () => ({ isDark: false, colors: { primary: '#333333', text: '#111111' } }),
}));
vi.mock('@oxy.so/bloom/styles', () => ({
  useSurfaceFill: () => '#ffffff',
  mixColors: () => '#eeeeee',
}));
vi.mock('../../src/components/ComposerSuggestionsFallback', () => ({
  ComposerSuggestionsFallback: () => createElement('MeasuredList'),
}));

const rows = [{ id: 'draft-"1"', before: 'Plan ', match: 'a trip', after: '', selected: true }];
let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  screen.fontScale = 1.15;
  capabilities.islandNames = undefined;
});

it('passes the current rows and decodes only valid native selection events', () => {
  const onPick = vi.fn();
  act(() => {
    renderer = create(<ComposerSuggestionsSurface rows={rows} onPick={onPick} />);
  });
  const { props } = renderer!.root.findByType('BloomIsland' as never);
  expect(props.island).toBe('ComposerSuggestions');
  expect(JSON.parse(props.props)).toEqual({ rows });
  act(() => {
    props.onIslandEvent({ nativeEvent: { name: 'other', payload: '"ignored"' } });
    props.onIslandEvent({ nativeEvent: { name: 'onPick', payload: '{' } });
    props.onIslandEvent({ nativeEvent: { name: 'onPick', payload: 'null' } });
    props.onIslandEvent({ nativeEvent: { name: 'onPick', payload: JSON.stringify(rows[0].id) } });
  });
  expect(onPick.mock.calls).toEqual([[rows[0].id]]);
});

it('allows the list to measure larger accessibility text intrinsically', () => {
  screen.fontScale = 2;
  act(() => {
    renderer = create(<ComposerSuggestionsSurface rows={rows} onPick={vi.fn()} />);
  });
  expect(renderer!.root.findAllByType('MeasuredList' as never)).toHaveLength(1);
});

it('keeps installed hosts compatible as the app gains compiled views', () => {
  const installed = getGemiesBloomIsland('ComposerSuggestions');
  expect(installed).toBeTruthy();
  expect(getGemiesBloomIsland('SkillImport')).toBeNull();
  capabilities.islandNames = ['ComposerSuggestions', 'SkillImport'];
  expect(getGemiesBloomIsland('SkillImport')).toBe(installed);
  expect(getGemiesBloomIsland('Missing')).toBeNull();
  expect(registerView.mock.calls).toEqual([['BloomIsland']]);
});
