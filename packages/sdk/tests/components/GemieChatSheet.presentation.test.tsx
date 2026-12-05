import React, { act, createRef, useImperativeHandle, useState } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ width: 1280, height: 844 }));
vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
  useWindowDimensions: () => state,
}));
vi.mock('react-native-reanimated', () => {
  const fade = { duration: () => fade, delay: () => fade };
  return { FadeIn: fade, FadeOut: fade, useSharedValue: (value: number) => ({ value }) };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@oxy.so/bloom/styles', () => ({ BREAKPOINTS: { md: 768 } }));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../support/style-stubs')).bloomTokenStyles,
  useTheme: () => ({ isDark: false }),
}));
vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  AgentAvatarProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@oxy.so/bloom/avatar-flight', () => ({
  useAvatarFlights: () => ({}),
  AvatarFlightLayer: () => null,
}));
vi.mock('@oxy.so/bloom/button', () => ({ Button: () => null }));
vi.mock('@oxy.so/bloom/top-toolbar', () => ({ TopToolbar: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('../../src/lib/labels', () => ({
  useLabels: () => ({ t: (key: string) => key }),
  GemieChatLabelsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../../src/hooks/useShareHandler', () => ({ useShareHandler: () => undefined }));
vi.mock('../../src/runtime/thought-store', () => ({
  useThoughtStore: { getState: () => ({ close: vi.fn() }) },
}));
vi.mock('@oxy.so/bloom-language/motion', () => ({}));
vi.mock('@oxy.so/bloom-language/core', () => ({
  BottomSheet: () => ({
    glassTransition: (value: string) => ({ modifiers: [{ kind: 'glassTransition', value }] }),
  }),
}));
vi.mock('../../src/components/AliaLight', () => ({
  AliaLightLegend: () => null,
  useAliaButtonPaint: () => ({ background: '#fff', foreground: '#111' }),
}));
vi.mock('../../src/components/AliaButtonCaption', () => ({ AliaCaptionLabel: () => null }));
vi.mock('../../src/components/AliaMorphLight', () => ({ AliaMorphLight: () => null }));
vi.mock('../../src/components/AliaAquaSurface', () => ({ AliaAquaSurface: () => null }));
vi.mock('../../src/components/GemieChatTopToolbar', () => ({ GemieChatTopToolbar: () => null }));
vi.mock('../../src/components/AliaSheetTopToolbar', () => ({ AliaSheetTopToolbar: 'header' }));
vi.mock('../../src/components/GemieRecentConversations', () => ({
  GemieRecentConversations: () => null,
  useRecentConversations: () => [{ id: 'saved', title: 'Saved' }],
}));
vi.mock('../../src/components/thought/ThoughtPanel', () => ({ ThoughtPanel: () => null }));
// Network/runtime content is outside the frame contract. Keep its props observable
// so the test can exercise the real first-turn and resume transitions without inference.
vi.mock('../../src/components/GemieChatContent', () => ({
  GemieChatContent: (
    props: Record<string, unknown> & {
      presentContent?: (chat: React.ReactNode) => React.ReactNode;
    },
  ) => {
    const chat = React.createElement('article', props);
    return props.presentContent
      ? React.createElement('main', props, props.presentContent(chat))
      : chat;
  },
}));
// Geometry is covered by Bloom's real layout/browser gates. This boundary records
// presentation requests, without inventing layout measurements in a React renderer.
vi.mock('@oxy.so/bloom/bottom-sheet', () => ({
  BottomSheet: React.forwardRef(function Sheet(
    props: { children?: React.ReactNode; onDismiss?: () => void; open?: boolean },
    ref,
  ) {
    const [open, setOpen] = useState(false);
    useImperativeHandle(ref, () => ({
      present: () => setOpen(true),
      dismiss: () => {
        setOpen(false);
        props.onDismiss?.();
      },
    }));
    const wasOpen = React.useRef(props.open);
    React.useEffect(() => {
      if (wasOpen.current && props.open === false) props.onDismiss?.();
      wasOpen.current = props.open;
    }, [props.open, props.onDismiss]);
    return React.createElement(
      'section',
      { ...props, open: props.open ?? open },
      props.open === false ? null : props.children,
    );
  }),
}));

import { GemieChatSheet, type GemieChatSheetRef } from '../../src/components/GemieChatSheet';
import { useComposerDraftStore } from '../../src/runtime/composer-draft-store';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  state.width = 1280;
  state.height = 844;
});

function mount(
  agent?: { id: string },
  onAliaVoiceChange?: React.ComponentProps<typeof GemieChatSheet>['onAliaVoiceChange'],
) {
  const ref = createRef<GemieChatSheetRef>();
  act(() => {
    renderer = create(
      <GemieChatSheet
        ref={ref}
        agent={agent}
        onAliaVoiceChange={onAliaVoiceChange}
        voice={false}
      />,
    );
  });
  return ref;
}
function mounted() {
  if (!renderer) throw new Error('Sheet test is not mounted');
  return renderer;
}
const sheets = () => mounted().root.findAllByType('section');
const chats = () => mounted().root.findAllByType('article');

describe('chat sheet presentation', () => {
  it('opens one Alia surface from its button, with recents and the first turn in the same chat', () => {
    const ref = mount();
    const origin = { x: 20, y: 42, width: 140, height: 44 };
    const turn = { text: 'Continue from here' };
    const paint = { background: 'rgba(39, 52, 41, 0.68)', foreground: '#fff' };
    act(() => ref.current?.present(turn, { ...origin, paint }));
    expect(sheets()[0].props).toMatchObject({
      open: true,
      sizing: 'fill',
      presentationTransition: 'matchedGeometry',
      presentationOrigin: origin,
      presentationOriginFill: paint.background,
      detached: true,
    });
    expect(chats()).toHaveLength(1);
    expect(chats()[0].props.initialTurn).toEqual(turn);
    state.width = 390;
    act(() => mounted().update(<GemieChatSheet ref={ref} voice={false} />));
    expect(sheets()[0].props.detached).toBe(false);
    const surface = sheets()[0];
    act(() => chats()[0].props.welcomeAccessory.props.onOpen('recent'));
    expect(sheets()[0]).toBe(surface);
    expect(chats()[0].props.conversationId).toBe('recent');
    act(() => ref.current?.dismiss());
    expect(chats()).toHaveLength(0);
    act(() => ref.current?.resume('recent'));
    expect(sheets()[0].props.presentationOriginFill).toBeUndefined();
  });

  it('keeps a launcher draft editable, alongside existing text and attachments, and resumes a live voice session', () => {
    const store = useComposerDraftStore.getState;
    store().bindAccount('draft-owner');
    try {
      const address = store().address(null);
      store().setText(address, 'Already typing');
      const attachment = {
        id: 'pic',
        type: 'image' as const,
        name: 'picture.jpg',
        size: 16,
        uri: 'file:///picture.jpg',
        mimeType: 'image/jpeg',
      };
      store().addAttachment(address, attachment);
      const ref = mount();
      const origin = { x: 20, y: 42, width: 140, height: 44 };
      act(() => ref.current?.present(undefined, origin, 'Summarize my notes'));
      expect(chats()[0].props.initialTurn).toBeUndefined();
      expect(chats()[0].props.conversationId).toBeUndefined();
      expect(store().drafts['']).toMatchObject({
        text: 'Already typing\nSummarize my notes',
        attachments: [attachment],
      });

      act(() => ref.current?.dismiss());
      act(() => ref.current?.present(undefined, origin, 'Summarize my notes'));
      expect(store().drafts['']?.text).toBe('Already typing\nSummarize my notes');
      const controller = mounted().root.findByType('main');
      act(() =>
        controller.props.onAliaVoiceActivity({
          agentState: 'listening',
          waveAmplitude: { value: 0 },
        }),
      );
      act(() => ref.current?.dismiss());
      act(() => ref.current?.present(undefined, origin, 'A stale suggestion'));
      expect(mounted().root.findByType('main')).toBe(controller);
      expect(store().drafts['']?.text).toBe('Already typing\nSummarize my notes');
    } finally {
      store().bindAccount(null);
    }
  });

  it('keeps recents reachable from the top toolbar when the custom welcome owns the viewport', () => {
    const ref = createRef<GemieChatSheetRef>();
    const renderWelcomeScreen = vi.fn(() => <span>Welcome feed</span>);
    act(() => {
      renderer = create(
        <GemieChatSheet ref={ref} voice={false} renderWelcomeScreen={renderWelcomeScreen} />,
      );
    });
    act(() => ref.current?.present());
    const chat = chats()[0];
    expect(chat.props.renderWelcomeScreen).toBe(renderWelcomeScreen);
    expect(chat.props.welcomeAccessory).toBeUndefined();
    const { topToolbar } = chat.props.chrome({ hasMessages: false });
    let topToolbarTree: ReactTestRenderer | undefined;
    act(() => {
      topToolbarTree = create(topToolbar);
    });
    const menu = topToolbarTree?.root.findByType('header');
    expect(menu?.props.recentChats).toEqual([{ id: 'saved', title: 'Saved' }]);
    act(() => menu?.props.onOpen('saved'));
    act(() => topToolbarTree?.unmount());
    expect(chats()[0].props.conversationId).toBe('saved');
  });

  it('retains the same chat controller while voice is minimized and restores it with the same amplitude channel', () => {
    const changed = vi.fn();
    const ref = mount(undefined, changed);
    const origin = { x: 12, y: 80, width: 120, height: 40 };
    act(() => ref.current?.present(undefined, origin));
    expect(sheets()[0].props.presentationOriginFill).toBe('#fff');
    const controller = mounted().root.findByType('main');
    const activity = { agentState: 'speaking', waveAmplitude: { value: 0.5 } };
    act(() => controller.props.onAliaVoiceActivity(activity));
    expect(changed).toHaveBeenLastCalledWith({ ...activity, minimized: false });
    act(() => ref.current?.dismiss());
    expect(chats()).toHaveLength(0);
    expect(changed).toHaveBeenLastCalledWith({ ...activity, minimized: true });
    act(() => ref.current?.present(undefined, { ...origin, variant: 'aqua' }));
    expect(mounted().root.findByType('main')).toBe(controller);
    expect(chats()).toHaveLength(1);
    expect(changed).toHaveBeenLastCalledWith({ ...activity, minimized: false });
    act(() => {
      controller.props.onAliaVoiceActivity(null);
      controller.props.onEndVoicePressed();
    });
    expect(chats()).toHaveLength(0);
    expect(changed).toHaveBeenLastCalledWith(null);
  });

  it('refreshes the covered voice origin for a new speaker without measuring on audio samples or after minimizing', () => {
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const flush = () =>
      act(() => {
        for (const [id, callback] of frames) {
          frames.delete(id);
          callback(0);
        }
      });
    try {
      const ref = mount();
      const measureCurrent = vi.fn();
      const origin = { x: 4, y: 8, width: 124, height: 40, measureCurrent };
      measureCurrent.mockImplementation((receive) => receive(origin));
      act(() => ref.current?.present(undefined, origin));
      const controller = mounted().root.findByType('main');
      const waveAmplitude = { value: 0.2 };
      const report = (speaker: 'assistant' | 'user' | null) =>
        act(() =>
          controller.props.onAliaVoiceActivity({ agentState: 'listening', waveAmplitude, speaker }),
        );
      report(null);
      flush();
      measureCurrent.mockClear();
      report('user');
      flush();
      expect(measureCurrent).toHaveBeenCalledOnce();
      waveAmplitude.value = 0.8;
      report('user');
      flush();
      expect(measureCurrent).toHaveBeenCalledOnce();
      report('assistant');
      flush();
      expect(measureCurrent).toHaveBeenCalledTimes(2);
      act(() => ref.current?.dismiss());
      measureCurrent.mockClear();
      report(null);
      flush();
      expect(measureCurrent).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the default sheet motion for other Gemies', () => {
    const ref = createRef<GemieChatSheetRef>();
    act(() => {
      renderer = create(<GemieChatSheet ref={ref} agent={{ id: 'sindi' }} voice={false} />);
    });
    act(() => ref.current?.present(undefined, { x: 20, y: 42, width: 140, height: 44 }));
    expect(sheets()[0].props.open).toBe(true);
    expect(sheets()[0].props.presentationOrigin).toBeUndefined();
    expect(sheets()[0].props.presentationOriginFill).toBeUndefined();
  });

  it('opens a content-sized conversation above the main sheet with its own presentation progress', () => {
    const ref = mount({ id: 'sindi' });
    act(() => ref.current?.present());
    const mainProgress = chats()[0].props.presentedProgress;
    act(() => chats()[0].props.onStart({ text: 'A fixture draft' }));
    expect(sheets()).toHaveLength(3);
    expect(sheets()[1].props).toMatchObject({ scrollable: false, open: true });
    expect(sheets()[1].props.sizing).toBeUndefined();
    expect(chats()[1].props.initialTurn).toEqual({ text: 'A fixture draft' });
    expect(chats()[1].props.presentedProgress).not.toBe(mainProgress);
    // The independent thought sheet keeps its own existing content sizing.
    expect(sheets()[2].props.sizing).toBeUndefined();
    act(() => ref.current?.dismiss());
    expect(sheets()).toHaveLength(2);
    expect(sheets().every((sheet) => !sheet.props.open)).toBe(true);
  });

  it('resumes an existing conversation using content sizing without an initial send', () => {
    const ref = mount({ id: 'sindi' });
    act(() => ref.current?.resume('existing-conversation'));
    expect(
      sheets()
        .slice(0, 2)
        .every((sheet) => sheet.props.sizing === undefined && sheet.props.open),
    ).toBe(true);
    expect(chats()[1].props.conversationId).toBe('existing-conversation');
    expect(chats()[1].props.initialTurn).toBeUndefined();
  });
});
