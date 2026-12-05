import type { TopToolbarProps } from '@oxy.so/bloom/top-toolbar';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The top toolbar's participants: the lead, then the others in the conversation, drawn as they are when
 * it opens (ADR 0020 §7, ADR 0042): nobody joins a chat mid-turn.
 */

const seen = vi.hoisted(() => ({
  avatars: [] as Array<{ size: number; character: unknown }>,
  groups: [] as Array<{ size: number; items: Array<{ id: string }> }>,
  headers: [] as TopToolbarProps[],
}));

vi.mock('@oxy.so/bloom/agent-avatar', () => ({
  AgentAvatar: (props: (typeof seen.avatars)[number]) => {
    seen.avatars.push(props);
    return null;
  },
}));
vi.mock('@oxy.so/bloom/avatar-group', () => ({
  AvatarGroup: (props: (typeof seen.groups)[number]) => {
    seen.groups.push(props);
    return null;
  },
}));
vi.mock('@oxy.so/bloom/top-toolbar', () => ({
  TopToolbar: (props: TopToolbarProps) => {
    seen.headers.push(props);
    return props.titleVisual;
  },
}));
vi.mock('@oxy.so/bloom/avatar-flight', () => ({ avatarJoinFlights: () => [] }));
vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
}));
vi.mock('../../src/lib/agent-character', () => ({ readAgentCharacter: (value: unknown) => value }));
vi.mock('../../src/lib/alia-character', () => ({ ALIA_AVATAR: { preset: 'alia' } }));

import { GemieParticipants, gemieParticipantsTitle } from '../../src/components/GemieParticipants';
import { ALIA_LEAD, groupParticipants } from '../../src/lib/participants';
import { useRealtimeActivityStore } from '../../src/realtime/activity';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
async function render(element: React.ReactElement) {
  await act(async () => {
    if (renderer === null) renderer = create(element);
    else renderer.update(element);
  });
}
const topToolbar = () => seen.headers.at(-1);

beforeEach(() => {
  seen.avatars = [];
  seen.groups = [];
  seen.headers = [];
});
afterEach(async () => {
  if (renderer !== null) await act(async () => renderer?.unmount());
  renderer = null;
  useRealtimeActivityStore.getState().clear();
});

describe('GemieParticipants', () => {
  it('leaves the visual empty while a non-Alia lead is still loading', async () => {
    await render(
      <GemieParticipants
        participants={{ lead: ALIA_LEAD, joined: [], leadPending: true }}
        title="Team"
        onPress={vi.fn()}
      />,
    );
    expect(topToolbar()?.title).toBe('Team');
    expect(topToolbar()?.titleVisual).toBeUndefined();
    expect(topToolbar()?.onPressTitle).toBeUndefined();
  });

  it('does not display Alia for a group whose profiles are unavailable', async () => {
    await render(<GemieParticipants participants={groupParticipants([])} />);
    expect(seen.avatars).toEqual([]);
    expect(topToolbar()?.title).toBeUndefined();
  });

  it('draws a single animated lead above the canonical title capsule', async () => {
    const lead = { ...ALIA_LEAD, id: 'sindi', name: 'Sindi', isAlia: false };
    await render(<GemieParticipants participants={{ lead, joined: [] }} />);
    expect(seen.avatars.at(-1)).toEqual({ character: lead.character, size: 80 });
    expect(topToolbar()).toMatchObject({
      title: 'Sindi',
      titleAccessibilityLabel: 'Sindi',
      titleLayout: 'stacked',
      titleAlign: 'center',
      titleAppearance: 'capsule',
      titleReveal: 'always',
    });
  });

  it('keeps a direct topToolbar on its lead, regardless of who is active in the thread', async () => {
    const lead = { ...ALIA_LEAD, id: 'pepe', name: 'Pepe', isAlia: false };
    const lumen = { ...lead, id: 'lumen', name: 'Lumen' };
    const conversationId = 'direct';
    const participants = { lead, joined: [lumen], directGemieId: lead.id, conversationId };
    await render(<GemieParticipants participants={participants} />);
    act(() => {
      useRealtimeActivityStore.getState().apply({
        conversationId,
        actor: { agentId: lumen.id, name: lumen.name },
        state: 'tool',
        ttlMs: 1_000,
      });
    });
    expect(topToolbar()?.title).toBe('Pepe');
    expect(seen.groups).toEqual([]);
    act(() => {
      useRealtimeActivityStore.getState().apply({
        conversationId,
        actor: { agentId: lead.id },
        state: 'writing',
        ttlMs: 1_000,
      });
    });
    expect(topToolbar()?.title).toBe('Pepe');
    expect(topToolbar()?.subtitle).toBeUndefined();
  });

  it('keeps every member in order and uses the real group title and one profile target', async () => {
    const lead = { ...ALIA_LEAD, id: 'pepe', name: 'Pepe', isAlia: false };
    const lumen = { id: 'lumen', name: 'Lumen', character: { preset: 'lumen' } as never };
    const onPress = vi.fn();
    const options = { title: 'Equipo de producto', titleAccessibilityLabel: 'Ver equipo', onPress };
    const title = gemieParticipantsTitle({ lead, joined: [lumen] }, options);
    await render(<GemieParticipants participants={{ lead, joined: [lumen] }} {...options} />);
    expect(seen.groups.at(-1)?.items.map(({ id }) => id)).toEqual(['pepe', 'lumen']);
    expect(seen.groups.at(-1)).toMatchObject({
      size: 80,
      layout: 'conversation',
      overflow: 'count',
    });
    expect(topToolbar()?.title).toBe(title.title);
    expect(topToolbar()?.titleAccessibilityLabel).toBe('Ver equipo');
    act(() => topToolbar()?.onPressTitle?.());
    expect(onPress).toHaveBeenCalledOnce();
  });
});
