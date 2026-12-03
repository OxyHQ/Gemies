import type { AvatarCharacter } from '@oxy.so/bloom/agent-avatar';
import TestRenderer, { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ View: 'View', Text: 'Text' }));
vi.mock(
  '@oxy.so/bloom/theme',
  async () => (await import('../../support/style-stubs')).bloomTokenStyles,
);
vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  AgentAvatar: 'AgentAvatar',
  avatarCharacterInColor: (character: AvatarCharacter, color: string | null) =>
    color === null ? character : { ...character, color },
  parseAvatarCharacter: (character: AvatarCharacter) => character,
}));

import { GemieWorking } from '../../../src/components/thread/GemieWorking';
import { groupParticipants } from '../../../src/lib/participants';
import { useConversationActivity, useRealtimeActivityStore } from '../../../src/realtime/activity';
import type { ActivityState } from '../../../src/realtime/contract';
import type { Message } from '../../../src/runtime/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const conversationId = 'conversation';
const participants = groupParticipants([
  { id: 'vera', name: 'Vera', character: { shape: 'rounded_cube', color: 'lime' } },
]);
const messages: Message[] = [
  {
    id: 'reply',
    role: 'assistant',
    content: 'Hello',
    agentInfo: { id: 'iko', name: 'Iko', color: 'blue' },
  },
];

function Probe() {
  const activity = useConversationActivity(conversationId);
  return <GemieWorking activity={activity} participants={participants} messages={messages} />;
}

function publish(
  agentId: string,
  state: ActivityState,
  conversation = conversationId,
  ttlMs = 30_000,
) {
  useRealtimeActivityStore.getState().apply({
    conversationId: conversation,
    actor: { agentId },
    state,
    ttlMs,
  });
}

function host(root: ReactTestInstance | undefined, type: string) {
  return root?.findAll((node) => (node.type as unknown) === type);
}

describe('GemieWorking', () => {
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;

  afterEach(() => {
    act(() => {
      renderer?.unmount();
      useRealtimeActivityStore.getState().clear();
    });
    vi.useRealTimers();
  });

  it('shows each actor and avatar from the current conversation only', () => {
    act(() => {
      renderer = TestRenderer.create(<Probe />);
    });
    expect(renderer?.toJSON()).toBeNull();
    act(() => {
      publish('vera', 'tool');
      publish('iko', 'writing');
      publish('different', 'thinking', 'another-conversation');
    });

    const root = renderer?.root;
    expect(host(root, 'Text')?.map((node) => node.children.join(''))).toEqual([
      'Vera is working…',
      'Iko is typing…',
    ]);
    expect(host(root, 'AgentAvatar')?.map((node) => node.props.character.color)).toEqual([
      'lime',
      'blue',
    ]);
  });

  it('clears an idle actor immediately and expires actors when heartbeats stop', () => {
    vi.useFakeTimers();
    act(() => {
      renderer = TestRenderer.create(<Probe />);
      publish('vera', 'tool', conversationId, 1000);
      publish('iko', 'writing', conversationId, 1000);
    });
    act(() => publish('vera', 'idle'));
    const visible = host(renderer?.root, 'Text');
    expect(visible?.map((node) => node.children.join(''))).toEqual(['Iko is typing…']);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(renderer?.toJSON()).toBeNull();
  });
});
