import type { PropsWithChildren, ReactNode } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import type { GemieCallBodyProps } from '../../src/components/voice/call-body-props';

const recorded = vi.hoisted(() => ({
  compiled: vi.fn((_props: GemieCallBodyProps) => null),
  shell: vi.fn(({ voiceBody }: { voiceBody: ReactNode }) => voiceBody),
  pill: vi.fn((_props: { duration: string; onExpand(): void }) => null),
  minimise: () => {},
}));
vi.mock('react-native', async () => (await import('../support/style-stubs')).reactNativeStyles);
vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  resolveAvatarCharacter: (character: unknown) => character,
  avatarBodyHex: () => '#ff9940',
}));
vi.mock('@oxy.so/bloom/page-header', () => ({ PageHeader: () => null }));
vi.mock('@oxy.so/bloom/button', () => ({ Button: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCollapseDiagonalLine', () => ({
  RiCollapseDiagonalLine: () => null,
}));
vi.mock('@oxy.so/bloom/call-ui', () => ({
  CallScreen: recorded.shell,
  CallMinimisedPill: recorded.pill,
}));
vi.mock('../../src/components/voice/compiled-call-body', () => ({
  getCallBody: () => recorded.compiled,
}));
vi.mock('../../src/components/voice/CallPresentation', () => ({
  CallPresentation: ({ children, onMinimise }: PropsWithChildren<{ onMinimise(): void }>) => {
    recorded.minimise = onMinimise;
    return children;
  },
}));
vi.mock('../../src/components/AmbientField', () => ({ AmbientField: () => null }));
vi.mock('../../src/components/GemieParticipants', () => ({ gemieParticipantsTitle: () => ({}) }));
vi.mock('@oxy.so/bloom/theme', () => ({ useTheme: () => ({ isDark: false }) }));

import { GemieCallScreen } from '../../src/components/voice/GemieCallScreen';
import { ALIA_AVATAR } from '../../src/lib/alia-character';

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('ticks only the compiled status and keeps the pickup time while minimised', () => {
  vi.useFakeTimers();
  const props = {
    participant: { id: 'pepe', name: 'Pepe', character: ALIA_AVATAR },
    onToggleMute() {},
    onToggleOutput() {},
    onEnd() {},
    isMuted: false,
    outputMuted: false,
  };
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(<GemieCallScreen {...props} answered={false} />);
  });
  act(() => {
    vi.advanceTimersByTime(4200);
  });
  act(() => tree.update(<GemieCallScreen {...props} answered />));
  const initialRenders = recorded.shell.mock.calls.length;
  act(() => {
    vi.advanceTimersByTime(2300);
  });
  expect(recorded.compiled.mock.lastCall?.[0].duration).toBe('00:02');
  expect(recorded.shell).toHaveBeenCalledTimes(initialRenders);
  act(() => {
    recorded.minimise();
  });
  expect(recorded.pill.mock.lastCall?.[0].duration).toBe('00:02');
  act(() => {
    vi.advanceTimersByTime(2700);
  });
  expect(recorded.pill.mock.lastCall?.[0].duration).toBe('00:05');
  act(() => recorded.pill.mock.lastCall?.[0].onExpand());
  expect(recorded.compiled.mock.lastCall?.[0].duration).toBe('00:05');
  act(() => tree.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
