import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';

const screen = vi.hoisted(() => ({
  fontScale: 1.15,
  platform: 'android',
  measureVersion: 0,
  islands: ['ComposerSuggestions'] as string[] | undefined,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return screen.platform;
    },
  },
  NativeModules: {
    GemieSheetChrome: { topToolbarVersion: 1 },
    GemiesBloom: {
      composerSuggestionsVersion: 1,
      get islandNames() {
        return screen.islands;
      },
    },
    BloomIslands: {
      directEventVersion: 1,
      get islandContentSizeVersion() {
        return screen.measureVersion;
      },
      get registeredIslands() {
        return screen.islands;
      },
    },
  },
  UIManager: {
    hasViewManagerConfig: (name: string) => name === 'BloomIsland',
    getViewManagerConfig: () => ({
      Constants: { islandContentSizeVersion: screen.measureVersion },
    }),
  },
  requireNativeComponent: (name: string) => name,
  useWindowDimensions: () => screen,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('@oxy.so/bloom/theme', () => ({
  useColorTokens: () => ({ mutedForeground: '#555555' }),
  useTheme: () => ({ isDark: false, colors: { primary: '#333333', text: '#111111' } }),
}));
vi.mock('@oxy.so/bloom/styles', () => ({
  useSurfaceFill: () => '#ffffff',
  mixColors: () => '#eeeeee',
}));
vi.mock('../../src/components/AliaTopToolbarCompat', () => ({
  AliaTopToolbarSurface: () => createElement('LegacySheetTopToolbar'),
}));
vi.mock('../../src/components/ComposerSuggestionsFallback', () => ({
  ComposerSuggestionsFallback: () => createElement('MeasuredList'),
}));

vi.mock('../../src/components/AskedQuestionsFallback', () => ({
  AskedQuestions: () => createElement('LegacyQuestionLines'),
}));

const rows = [{ id: 'draft-"1"', before: 'Plan ', match: 'a trip', after: '', selected: true }];
let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  vi.resetModules();
  screen.fontScale = 1.15;
  screen.measureVersion = 0;
  screen.platform = 'android';
  screen.islands = ['ComposerSuggestions'];
});

it.each(['android', 'ios'])('decodes selection from the compiled %s view', async (platform) => {
  screen.platform = platform;
  const { ComposerSuggestionsSurface } = await import(
    '../../src/components/ComposerSuggestionsSurface.native'
  );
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

it('allows the list to measure larger accessibility text intrinsically', async () => {
  const { ComposerSuggestionsSurface } = await import(
    '../../src/components/ComposerSuggestionsSurface.native'
  );
  screen.fontScale = 2;
  act(() => {
    renderer = create(<ComposerSuggestionsSurface rows={rows} onPick={vi.fn()} />);
  });
  expect(renderer!.root.findAllByType('MeasuredList' as never)).toHaveLength(1);
});

it('keeps an iOS binary without this compiled module usable', async () => {
  screen.platform = 'ios';
  screen.islands = [];
  const { ComposerSuggestionsSurface } = await import(
    '../../src/components/ComposerSuggestionsSurface.native'
  );
  act(() => {
    renderer = create(<ComposerSuggestionsSurface rows={rows} onPick={vi.fn()} />);
  });
  expect(renderer!.root.findAllByType('MeasuredList' as never)).toHaveLength(1);
});

it.each(['android', 'ios'])(
  'registers only the compiled surfaces installed on %s',
  async (platform) => {
    screen.platform = platform;
    const { getGemiesBloomIsland } = await import('../../src/components/bloom-island');
    const installed = getGemiesBloomIsland('ComposerSuggestions');
    expect(installed).toBeTruthy();
    expect(getGemiesBloomIsland('SkillImport')).toBeNull();
    screen.islands = ['ComposerSuggestions', 'SkillImport'];
    expect(getGemiesBloomIsland('SkillImport')).toBe(installed);
    expect(getGemiesBloomIsland('Unknown')).toBeNull();
  },
);

it.each(['ios', 'android'])(
  'requires native measurement for an inline surface on %s',
  async (platform) => {
    screen.platform = platform;
    screen.islands = ['MemorySettings'];
    const { getGemiesBloomIsland } = await import('../../src/components/bloom-island');
    expect(getGemiesBloomIsland('MemorySettings', { measureContent: true })).toBeNull();
    screen.measureVersion = 1;
    expect(getGemiesBloomIsland('MemorySettings', { measureContent: true })).toBeTruthy();
    expect(getGemiesBloomIsland('NotInstalled', { measureContent: true })).toBeNull();
  },
);

it.each(['android', 'ios'])(
  'sizes the compiled %s question history to wrapped text',
  async (platform) => {
    screen.platform = platform;
    screen.measureVersion = 1;
    screen.islands = ['Questions'];
    const { AskedQuestions } = await import('../../src/components/AskedQuestions.native');
    const labels = ['A long question?', 'A long question?'];
    const questions = labels.map((question) => ({ question, options: [], multiSelect: false }));
    act(() => {
      renderer = create(<AskedQuestions questions={questions} />);
    });
    const view = renderer!.root.findByType('BloomIsland' as never);
    expect(JSON.parse(view.props.props)).toEqual({ labels });
    expect(JSON.parse(view.props.themeColors).mutedForeground).toBe('#555555');
    act(() => {
      view.props.onIslandContentSizeChange({ nativeEvent: { width: 220, height: 88 } });
    });
    expect(view.props.style.height).toBe(88);
    act(() => {
      view.props.onIslandContentSizeChange({ nativeEvent: { width: 0, height: 0 } });
    });
    expect(view.props.style.height).toBe(88);
    screen.islands = [];
    act(() => {
      renderer!.update(<AskedQuestions questions={questions} />);
    });
    expect(renderer!.root.findByType('LegacyQuestionLines' as never)).toBeTruthy();
  },
);

it('recognises an installed Android composer from before island names were advertised', async () => {
  screen.islands = undefined;
  const { getGemiesBloomIsland } = await import('../../src/components/bloom-island');
  expect(getGemiesBloomIsland('ComposerSuggestions')).toBeTruthy();
  expect(getGemiesBloomIsland('SkillImport')).toBeNull();
});

it.each(['android', 'ios'])(
  'opens history and minimizes from the native %s Alia toolbar',
  async (platform) => {
    screen.platform = platform;
    screen.measureVersion = 1;
    // Swift registers app-specific chrome through its own module. The generic
    // registry advertises the generated toolbar, not its owning navigation bar.
    screen.islands = platform === 'ios' ? ['AliaSheetToolbarActions'] : ['AliaSheetTopToolbar'];
    const { AliaTopToolbarSurface } = await import(
      '../../src/components/AliaTopToolbarSurface.native'
    );
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    const onNewChat = vi.fn();
    const id = 'thread-"1"';
    const props = {
      inVoice: false,
      recentChats: [{ id, title: 'Weekend plan' }],
      canStartChat: true,
      recentLabel: 'Recientes',
      newChatLabel: 'Nuevo chat',
      closeLabel: 'Cerrar',
      minimizeLabel: 'Minimizar',
      onOpen,
      onNewChat,
      onDismiss,
    };
    act(() => {
      renderer = create(<AliaTopToolbarSurface {...props} />);
    });
    const view = renderer!.root.findByType('BloomIsland' as never);
    expect(view.props.island).toBe('AliaSheetTopToolbar');
    expect(JSON.parse(view.props.props).recentChats).toEqual(props.recentChats);
    expect(view.props.measureContent).toBe(true);
    act(() => {
      view.props.onIslandEvent({ nativeEvent: { name: 'onOpen', payload: JSON.stringify(id) } });
      view.props.onIslandEvent({ nativeEvent: { name: 'onNewChat', payload: 'null' } });
      renderer!.update(<AliaTopToolbarSurface {...props} inVoice />);
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(id);
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(JSON.parse(view.props.props).inVoice).toBe(true);
    act(() => {
      view.props.onIslandEvent({ nativeEvent: { name: 'onDismiss', payload: 'null' } });
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  },
);
