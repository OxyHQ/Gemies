import type { TopToolbarProps } from '@oxy.so/bloom/top-toolbar';
import type React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({
  items: [] as Array<Record<string, unknown>>,
  rows: [] as Array<Record<string, unknown>>,
  avatars: [] as Array<{ character: unknown; size: number }>,
  groups: [] as Array<{ items: Array<{ name: string; character: unknown }> }>,
  headers: [] as TopToolbarProps[],
  shell: null as Record<string, unknown> | null,
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  View: 'View',
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: Object.assign(
    (props: Record<string, unknown>) => {
      seen.items.push(props);
      return null;
    },
    { Group: ({ children }: { children?: React.ReactNode }) => children },
  ),
}));
vi.mock('@oxy.so/bloom/icons/RiDeleteBin6Line', () => ({ RiDeleteBin6Line: 'bin-icon' }));
vi.mock('@oxy.so/bloom/icons/RiMenuLine', () => ({ RiMenuLine: 'nav-icon' }));
vi.mock('@oxy.so/bloom/icons/RiMoreFill', () => ({ RiMoreFill: 'more-icon' }));
vi.mock('../../src/components/VoiceModeIcon', () => ({ VoiceModeIcon: 'alia-voice-icon' }));
vi.mock('@oxy.so/bloom/icons/RiPhoneLine', () => ({ RiPhoneLine: 'phone-icon' }));
vi.mock('@oxy.so/bloom/icons/RiShare2Line', () => ({ RiShare2Line: 'share-icon' }));
vi.mock('@oxy.so/bloom/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children?: React.ReactNode }) => children,
  DropdownMenuTrigger: ({ children }: { children?: React.ReactNode }) => children,
  DropdownMenuContent: ({ children }: { children?: React.ReactNode }) => children,
  DropdownMenuItem: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    seen.rows.push(props);
    return null;
  },
}));
vi.mock('@oxy.so/bloom/top-toolbar', () => ({
  TopToolbar: (props: TopToolbarProps) => {
    seen.headers.push(props);
    return (
      <>
        {props.leading}
        {props.titleVisual}
        {props.actions}
      </>
    );
  },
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
vi.mock('@oxy.so/bloom/ai-chat', () => ({ useAiChatShell: () => seen.shell }));
vi.mock('@oxy.so/bloom/avatar-flight', () => ({
  useAvatarJoin: ({ arrivals }: { arrivals: Array<{ agent: unknown }> }) =>
    arrivals.map((arrival) => arrival.agent),
}));
vi.mock('../../src/lib/alia-character', () => ({ ALIA_AVATAR: { preset: 'alia' } }));
vi.mock('../../src/lib/agent-character', () => ({ readAgentCharacter: (value: unknown) => value }));

import { GemieChatTopToolbar } from '../../src/components/GemieChatTopToolbar';
import { GemieParticipantsTopToolbar } from '../../src/components/GemieParticipantsTopToolbar';
import { ALIA_LEAD, type GemieChatParticipants } from '../../src/lib/participants';

/** Alia alone: the top toolbar of a conversation nobody else has joined. */
const ALONE: GemieChatParticipants = { lead: ALIA_LEAD, joined: [] };
import { GemieChatLabelsProvider } from '../../src/lib/labels';

function render(element: React.ReactElement): TestRenderer.ReactTestRenderer {
  let renderer: TestRenderer.ReactTestRenderer | null = null;
  act(() => {
    renderer = TestRenderer.create(element);
  });
  if (renderer === null) throw new Error('The topToolbar did not render.');
  return renderer;
}

const item = (label: string) => seen.items.find((props) => props.accessibilityLabel === label);
const topToolbar = () => seen.headers.at(-1);

describe('GemieChatTopToolbar', () => {
  beforeEach(() => {
    seen.items = [];
    seen.rows = [];
    seen.avatars = [];
    seen.groups = [];
    seen.headers = [];
    seen.shell = null;
  });

  const team = () => seen.groups.at(-1)?.items.map((agent) => agent.name);

  it('shows no profile on an empty chat', () => {
    render(<GemieChatTopToolbar participants={ALONE} hasMessages={false} onClear={vi.fn()} />);

    expect(seen.avatars).toEqual([]);
    expect(seen.headers).toEqual([]);
  });

  it('shows Alia alone once there is a conversation', () => {
    render(<GemieChatTopToolbar participants={ALONE} hasMessages onClear={vi.fn()} />);

    expect(topToolbar()).toMatchObject({
      title: 'Alia',
      titleLayout: 'inline',
      titleAlign: 'center',
      titleAppearance: 'capsule',
      titleReveal: 'always',
    });
    expect(seen.avatars).toEqual([]);
    expect(topToolbar()?.titleVisual).toBeUndefined();
  });

  it('names all participants and draws the Gemies in their group order', () => {
    const joined = ['lumi', 'atlas'].map((id) => ({
      id,
      name: id.toUpperCase(),
      character: { shape: 'heart', color: id } as never,
    }));
    render(
      <GemieChatTopToolbar
        participants={{ lead: ALIA_LEAD, joined }}
        hasMessages
        onClear={vi.fn()}
      />,
    );

    expect(topToolbar()?.title).toBe('Alia + LUMI + ATLAS');
    expect(team()).toEqual(['LUMI', 'ATLAS']);
    expect(seen.groups.at(-1)?.items.map((agent) => agent.character)).toEqual([
      { shape: 'heart', color: 'lumi' },
      { shape: 'heart', color: 'atlas' },
    ]);
  });

  it('runs the host action when the profile is pressed, and is inert without one', () => {
    const onProfilePress = vi.fn();
    render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages
        onClear={vi.fn()}
        onProfilePress={onProfilePress}
      />,
    );
    topToolbar()?.onPressTitle?.();
    expect(onProfilePress).toHaveBeenCalledTimes(1);

    render(<GemieChatTopToolbar participants={ALONE} hasMessages onClear={vi.fn()} />);
    expect(topToolbar()?.onPressTitle).toBeUndefined();
  });

  it('draws a back button at the start, named in the host’s words, only where there is somewhere to go', () => {
    const onBack = vi.fn();
    render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages={false}
        onClear={vi.fn()}
        onBack={onBack}
      />,
    );
    expect(topToolbar()?.backLabel).toBe('Back');
    topToolbar()?.onBack?.();
    expect(onBack).toHaveBeenCalledTimes(1);

    seen.headers = [];
    render(<GemieChatTopToolbar participants={ALONE} hasMessages={false} onClear={vi.fn()} />);
    expect(topToolbar()).toBeUndefined();
  });

  it('lets the host’s own start content take the back button’s place', () => {
    render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages={false}
        onClear={vi.fn()}
        onBack={vi.fn()}
        leading={<>drawer</>}
      />,
    );
    expect(topToolbar()?.onBack).toBeNull();
    expect(topToolbar()?.leading).toBeDefined();
  });

  it('draws nothing over an empty chat: there is nothing to do there', () => {
    const renderer = render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages={false}
        onClear={vi.fn()}
        onShare={vi.fn()}
      />,
    );
    expect(renderer.toJSON()).toBeNull();
    expect(seen.items).toEqual([]);
  });

  it('keeps what the host brought on an empty chat, but not share or the menu', () => {
    render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages={false}
        onClear={vi.fn()}
        onBack={vi.fn()}
        onShare={vi.fn()}
        menu={<>host rows</>}
      />,
    );
    expect(topToolbar()?.onBack).toBeTypeOf('function');
    expect(item('Share')).toBeUndefined();
    expect(item('More')).toBeUndefined();
  });

  it('draws share with a conversation, where the host can share', () => {
    const onShare = vi.fn();
    render(
      <GemieChatTopToolbar participants={ALONE} hasMessages onClear={vi.fn()} onShare={onShare} />,
    );
    (item('Share')?.onPress as () => void)();
    expect(onShare).toHaveBeenCalledTimes(1);

    seen.items = [];
    render(<GemieChatTopToolbar participants={ALONE} hasMessages onClear={vi.fn()} />);
    expect(item('Share')).toBeUndefined();
  });

  it('has the three-dots menu with a conversation, Clear in it after the host’s rows', () => {
    const onClear = vi.fn();
    render(
      <GemieChatTopToolbar
        participants={ALONE}
        hasMessages
        onClear={onClear}
        menu={<>host rows</>}
      />,
    );
    expect(item('More')).toBeDefined();
    expect(seen.rows).toHaveLength(1);
    expect(seen.rows[0]?.tone).toBe('danger');
    (seen.rows[0]?.onPress as () => void)();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('puts a direct Gemie’s phone in the top toolbar before the first message and after it', () => {
    const startVoice = vi.fn();
    const participants = { ...ALONE, directGemieId: 'other-gemie' };
    for (const hasMessages of [false, true]) {
      seen.items = [];
      render(
        <GemieChatTopToolbar
          participants={participants}
          hasMessages={hasMessages}
          onClear={vi.fn()}
          startVoice={startVoice}
        />,
      );
      expect(seen.items.at(-1)).toMatchObject({
        leadingIcon: 'phone-icon',
        accessibilityLabel: 'Start voice call',
      });
      (item('Start voice call')?.onPress as () => void)();
    }
    expect(startVoice).toHaveBeenCalledTimes(2);
    seen.items = [];
    render(
      <GemieChatTopToolbar
        participants={participants}
        hasMessages
        onClear={vi.fn()}
        startVoice={startVoice}
        voiceBusy
      />,
    );
    expect(seen.items.at(-1)).toMatchObject({
      accessibilityLabel: 'Start voice call',
      disabled: true,
    });
  });

  it('leaves voice out of the headers of Alia and groups', () => {
    for (const participants of [
      ALONE,
      { ...ALONE, directGemieId: ALIA_LEAD.id },
      { lead: { ...ALIA_LEAD, id: 'peer' }, joined: [ALIA_LEAD] },
    ]) {
      seen.items = [];
      render(
        <GemieChatTopToolbar
          participants={participants}
          hasMessages
          onClear={vi.fn()}
          startVoice={vi.fn()}
        />,
      );
      expect(item('Start voice')).toBeUndefined();
      expect(item('Start voice call')).toBeUndefined();
    }
  });

  it('uses the same named profile and preserves the compact shell controls', () => {
    const openNav = vi.fn();
    const openPanel = vi.fn();
    seen.shell = {
      compact: true,
      navCollapsed: true,
      hasNav: true,
      hasPanel: true,
      panelIcon: 'panel-icon',
      labels: { openNavigation: 'Conversations', openPanel: () => 'Panel' },
      openNav,
      openPanel,
    };
    render(<GemieParticipantsTopToolbar participants={ALONE} />);
    expect(topToolbar()).toMatchObject({ title: 'Alia', titleLayout: 'inline', onBack: null });
    (item('Conversations')?.onPress as () => void)();
    (item('Panel')?.onPress as () => void)();
    expect(openNav).toHaveBeenCalledOnce();
    expect(openPanel).toHaveBeenCalledOnce();
  });

  it("takes the host's labels for its buttons", () => {
    render(
      <GemieChatLabelsProvider labels={{ back: 'Volver', share: 'Compartir', more: 'Más' }}>
        <GemieChatTopToolbar
          participants={ALONE}
          hasMessages
          onClear={vi.fn()}
          onBack={vi.fn()}
          onShare={vi.fn()}
        />
      </GemieChatLabelsProvider>,
    );
    expect(topToolbar()?.backLabel).toBe('Volver');
    expect(item('Compartir')).toBeDefined();
    expect(item('Más')).toBeDefined();
  });
});
