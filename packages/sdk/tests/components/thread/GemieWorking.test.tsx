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
vi.mock('@oxy.so/bloom/chat-indicators', () => ({ TypingDots: 'TypingDots' }));

import { GemieWorking, useStreamWriting } from '../../../src/components/thread/GemieWorking';
import { GemieChatLabelsProvider } from '../../../src/lib/labels';
import { type GemieChatParticipants, groupParticipants } from '../../../src/lib/participants';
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

function Probe({
  scope = participants,
  live = messages,
}: {
  scope?: GemieChatParticipants;
  live?: Message[];
}) {
  const activity = useConversationActivity(conversationId);
  return (
    <GemieWorking
      activity={useStreamWriting(activity, live, scope, undefined, conversationId)}
      participants={scope}
      messages={live}
    />
  );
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
      'Iko is typing',
    ]);
    expect(host(root, 'AgentAvatar')?.map((node) => node.props.character.color)).toEqual([
      'lime',
      'blue',
    ]);
    expect(host(root, 'TypingDots')).toHaveLength(1);
    expect(host(root, 'TypingDots')?.[0]?.props.label).toBeUndefined();
    expect(host(root, 'Text')?.[1]?.props['aria-live']).toBe('polite');
  });

  it('shows only the direct Gemie even while another actor is working in the same channel', () => {
    act(() => {
      renderer = TestRenderer.create(
        <Probe scope={{ ...participants, directGemieId: participants.lead.id }} />,
      );
      publish('iko', 'tool');
    });
    expect(renderer?.toJSON()).toBeNull();
    act(() => publish('vera', 'writing'));
    expect(host(renderer?.root, 'Text')?.map((node) => node.children.join(''))).toEqual([
      'Vera is typing',
    ]);
  });

  it('keeps the name visible while waiting for the correct portrait', () => {
    act(() => {
      renderer = TestRenderer.create(<Probe />);
      useRealtimeActivityStore.getState().apply({
        conversationId,
        actor: { agentId: 'pending', name: 'Gina' },
        state: 'tool',
        ttlMs: 30000,
      });
    });
    expect(host(renderer?.root, 'AgentAvatar')).toHaveLength(0);
    expect(host(renderer?.root, 'Text')?.[0]?.children.join('')).toBe('Gina is working…');
  });

  it('keeps one local writer through both thoughts and clears it when the stream settles', () => {
    const render = (content: string, isStreaming: boolean) => (
      <GemieChatLabelsProvider labels={{ locale: 'es' }}>
        <Probe live={[{ id: 'local', role: 'assistant', content, isStreaming }]} />
      </GemieChatLabelsProvider>
    );
    act(() => {
      renderer = TestRenderer.create(render('\u2029', true));
    });
    expect(renderer?.toJSON()).toBeNull();
    act(() => renderer?.update(render('Primer pensamiento.\u2029', true)));
    expect(host(renderer?.root, 'Text')?.map((node) => node.children.join(''))).toEqual([
      'Vera está escribiendo',
    ]);
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
    act(() => publish('vera', 'writing'));
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
    act(() => publish('vera', 'idle'));
    act(() => renderer?.update(render('Primer pensamiento.\u2029Segundo pensamiento.', true)));
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
    act(() => renderer?.update(render('Primer pensamiento.\u2029Segundo pensamiento.', false)));
    expect(renderer?.toJSON()).toBeNull();
  });

  it.each(['completed', 'cancelled', 'failed'] as const)(
    'clears a %s local reply before socket idle and shows a new remote turn',
    (turnOutcome) => {
      const first: Message = { ...messages[0]!, isStreaming: true };
      act(() => {
        renderer = TestRenderer.create(<Probe live={[first]} />);
        publish('iko', 'writing');
      });
      expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);

      act(() => renderer?.update(<Probe live={[{ ...first, isStreaming: false, turnOutcome }]} />));
      expect(renderer?.toJSON()).toBeNull();
      act(() => publish('iko', 'writing'));
      expect(renderer?.toJSON()).toBeNull();

      // A new remote phase can arrive before the local transcript has that reply.
      act(() => publish('iko', 'thinking'));
      expect(host(renderer?.root, 'Text')?.[0]?.children.join('')).toBe('Iko is thinking…');
      act(() => publish('iko', 'writing'));
      expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
      act(() => publish('iko', 'idle'));
      expect(renderer?.toJSON()).toBeNull();
    },
  );

  it('reports a known running tool after a partial reply, including before socket updates', () => {
    const partial: Message = {
      ...messages[0]!,
      isStreaming: true,
      toolInvocations: [{ toolCallId: '1', toolName: 'search', state: 'call' }],
    };
    act(() => {
      renderer = TestRenderer.create(<Probe live={[partial]} />);
    });
    expect(host(renderer?.root, 'Text')?.[0]?.children.join('')).toBe('Iko is working…');
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(0);
    act(() => publish('iko', 'writing'));
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(0);

    const answered: Message = {
      ...partial,
      toolInvocations: [{ toolCallId: '1', toolName: 'search', state: 'result' }],
    };
    act(() => renderer?.update(<Probe live={[answered]} />));
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
  });

  it('starts a new local reply by the same Gemie while the previous socket phase is suppressed', () => {
    const first: Message = { ...messages[0]!, isStreaming: true };
    act(() => {
      renderer = TestRenderer.create(<Probe live={[first]} />);
      publish('iko', 'writing');
    });
    const settled = { ...first, isStreaming: false };
    act(() => renderer?.update(<Probe live={[settled]} />));
    expect(renderer?.toJSON()).toBeNull();
    act(() =>
      renderer?.update(<Probe live={[settled, { ...first, id: 'next', content: 'New reply' }]} />),
    );
    expect(host(renderer?.root, 'TypingDots')).toHaveLength(1);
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
    expect(visible?.map((node) => node.children.join(''))).toEqual(['Iko is typing']);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(renderer?.toJSON()).toBeNull();
  });
});
