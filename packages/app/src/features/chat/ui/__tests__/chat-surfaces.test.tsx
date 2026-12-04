import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TopToolbarProps } from '@oxy.so/bloom/top-toolbar';

/**
 * The chat's new Bloom surfaces, by what they DO rather than how they look:
 * the top toolbar's menu offers exactly the actions the screen can honour, and a
 * page's top toolbar on a phone carries the menu and panel buttons the mobile
 * top toolbar used to.
 */

const shell = vi.hoisted(() => ({
  value: null as null | Record<string, unknown>,
}));
const ui = vi.hoisted(() => ({
  rightPanel: null as null | string,
  canvasArtifacts: [] as { type: string }[],
  setRightPanel: (panel: string | null) => {
    ui.rightPanel = panel;
  },
}));
vi.mock('@/features/notifications/ui/notifications-bell', () => ({
  NotificationsBell: () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiEditLine', () => ({ RiEditLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSideBarLine', () => ({ RiSideBarLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiDashboardLine', () => ({ RiDashboardLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiListUnordered', () => ({ RiListUnordered: () => null }));
vi.mock('@/features/chat/runtime/ui-store', () => {
  const useUIStore = (select: (state: Record<string, unknown>) => unknown) => select(ui);
  useUIStore.getState = () => ui;
  return { useUIStore };
});

vi.mock('react-native', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return { View: host('View') };
});

vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key, locale: 'en' }),
}));
vi.mock('@/shared/platform/useColorScheme', () => ({
  useColorScheme: () => ({ colors: { primary: '#000' } }),
}));
vi.mock('@gemies/sdk', () => ({ IdentityMark: () => null }));

vi.mock('@oxy.so/bloom/dropdown-menu', async () => {
  const ReactModule = await import('react');
  const host =
    (name: string) =>
    ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      ReactModule.createElement(name, props, children);
  return {
    DropdownMenu: host('Menu'),
    DropdownMenuTrigger: host('Trigger'),
    DropdownMenuContent: host('Content'),
    DropdownMenuItem: host('MenuItem'),
    DropdownMenuSub: host('Sub'),
    DropdownMenuSubTrigger: host('SubTrigger'),
    DropdownMenuSubContent: host('SubContent'),
    DropdownMenuSeparator: host('Separator'),
    DropdownMenuLabel: host('MenuLabel'),
  };
});
vi.mock('@oxy.so/bloom/agent-avatar', () => ({ AgentAvatar: () => null }));
vi.mock('@oxy.so/bloom/button', async () =>
  (await import('@/shared/testing/bloom-button-stub')).buttonModule(),
);
const surfaces = vi.hoisted(() => ({
  confirm: vi.fn(async (_options: Record<string, unknown>) => true),
}));
vi.mock('@oxy.so/bloom/surfaces', () => surfaces);
for (const icon of [
  'RiBookOpenLine',
  'RiChat3Line',
  'RiDeleteBinLine',
  'RiDeleteBin6Line',
  'RiTerminalBoxLine',
  'RiDownloadLine',
  'RiMoreFill',
  'RiSearchLine',
  'RiMenuLine',
  'RiShareLine',
  'RiShare2Line',
  'RiGroupLine',
  'RiEyeOffLine',
  'RiNotification3Line',
]) {
  vi.doMock(`@oxy.so/bloom/icons/${icon}`, () => ({ [icon]: () => null }));
}

vi.mock('@oxy.so/bloom/ai-chat', () => ({ useAiChatShell: () => shell.value }));
vi.mock('@oxy.so/bloom/top-toolbar', async () => {
  const ReactModule = await import('react');
  return {
    TopToolbar: ({ leading, actions, ...props }: TopToolbarProps) =>
      ReactModule.createElement(
        'TopToolbar',
        props,
        leading,
        typeof actions === 'function'
          ? actions({ compact: Boolean(shell.value?.actionsCompact), spacious: false })
          : actions,
      ),
  };
});

const { ChatTopToolbarActions } = await import('@/features/chat/ui/chat-top-toolbar-actions');
const { ShellTopToolbar } = await import('@/shared/ui/page-chrome');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;
function render(element: React.ReactElement): ReactTestRenderer {
  act(() => {
    renderer = create(element);
  });
  return renderer as unknown as ReactTestRenderer;
}
afterEach(() => {
  if (renderer !== null) act(() => renderer?.unmount());
  renderer = null;
  shell.value = null;
});

const descendants = (parent: ReactTestInstance, host: string) =>
  parent.findAll((node) => node.type === host);

const all = (r: ReactTestRenderer, name: string) => descendants(r.root, name);

describe('ChatTopToolbarActions', () => {
  const labels = (r: ReactTestRenderer) =>
    all(r, 'MenuItem').map((item) => item.props.children as string);

  it('opens Context for the one participant from a top toolbar button', () => {
    const openContext = vi.fn();
    const r = render(
      <ChatTopToolbarActions
        agents={[{ id: 'agent-1', name: 'Pixel', character: {} as never }]}
        onOpenAgentContext={openContext}
      />,
    );
    const button = all(r, 'Button').find(
      (node) => node.props.accessibilityLabel === 'chatTopToolbar.contextNamed',
    );
    expect(button).toBeDefined();
    act(() => button?.props.onPress());
    expect(openContext).toHaveBeenCalledWith('agent-1');
  });

  it('opens Context for the selected participant in a group', () => {
    const openContext = vi.fn();
    const r = render(
      <ChatTopToolbarActions
        agents={[
          { id: 'agent-1', name: 'Pixel', character: {} as never },
          { id: 'agent-2', name: 'Koa', character: {} as never },
        ]}
        onOpenAgentContext={openContext}
      />,
    );
    const choices = all(r, 'MenuItem').filter(
      (node) => node.props.children === 'chatTopToolbar.contextNamed',
    );
    expect(choices).toHaveLength(2);
    act(() => choices[1].props.onPress());
    expect(openContext).toHaveBeenCalledWith('agent-2');
  });

  it('keeps context, sharing and notifications reachable from the compact menu', async () => {
    const openContext = vi.fn();
    const onShare = vi.fn(async () => undefined);
    const onOpenNotifications = vi.fn();
    const r = render(
      <ChatTopToolbarActions
        compact
        agents={[{ id: 'agent-1', name: 'Pixel', character: {} as never }]}
        onOpenAgentContext={openContext}
        onShare={onShare}
        onOpenNotifications={onOpenNotifications}
      />,
    );
    expect(all(r, 'Button').map((node) => node.props.accessibilityLabel)).toEqual([
      'chatTopToolbar.moreOptions',
    ]);
    for (const label of [
      'chatTopToolbar.contextNamed',
      'chatTopToolbar.share',
      'sidebar.notifications',
    ]) {
      const item = all(r, 'MenuItem').find((node) => node.props.children === label);
      expect(item).toBeDefined();
      await act(async () => item?.props.onPress());
    }
    expect(openContext).toHaveBeenCalledWith('agent-1');
    expect(onShare).toHaveBeenCalledOnce();
    expect(onOpenNotifications).toHaveBeenCalledOnce();
  });

  it('keeps browsing and sharing actions in their own named submenus', () => {
    const r = render(
      <ChatTopToolbarActions
        compact
        onSearch={vi.fn()}
        onOpenTerminal={vi.fn()}
        onShare={vi.fn()}
        onStopSharing={vi.fn()}
        onExport={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    const groups = all(r, 'Sub').map((group) => ({
      label: descendants(group, 'SubTrigger')[0].props.children,
      actions: descendants(group, 'MenuItem').map((item) => item.props.children),
    }));
    expect(groups).toEqual([
      {
        label: 'chatTopToolbar.conversationMenu',
        actions: [
          'chatTopToolbar.searchThread',
          'chatTopToolbar.showPanel',
          'chatTopToolbar.agentTerminal',
          'chatTopToolbar.usage',
        ],
      },
      {
        label: 'chatTopToolbar.sharingMenu',
        actions: ['chatTopToolbar.share', 'chatTopToolbar.stopSharing', 'chat.exportMarkdown'],
      },
    ]);
    expect(labels(r)).toContain('chatTopToolbar.clearConversation');
  });

  it('hides the sharing submenu when there is nothing to share, revoke or export', () => {
    const r = render(<ChatTopToolbarActions />);
    expect(all(r, 'SubTrigger').map((item) => item.props.children)).toEqual([
      'chatTopToolbar.conversationMenu',
    ]);
  });

  it('offers search, the panel, export and delete when the screen can do all of them', () => {
    const r = render(
      <ChatTopToolbarActions onSearch={vi.fn()} onExport={vi.fn()} onDelete={vi.fn()} />,
    );
    expect(labels(r)).toEqual([
      'chatTopToolbar.searchThread',
      'chatTopToolbar.showPanel',
      'chatTopToolbar.usage',
      'chat.exportMarkdown',
      'chat.deleteConversation',
    ]);
  });

  it('offers find and the list of turns once there is something to move around in', () => {
    const onFind = vi.fn();
    const onJumpToTurn = vi.fn();
    const r = render(<ChatTopToolbarActions onFind={onFind} onJumpToTurn={onJumpToTurn} />);
    expect(labels(r).slice(0, 2)).toEqual([
      'chatTopToolbar.findInConversation',
      'chatTopToolbar.jumpToTurn',
    ]);
    act(() => all(r, 'MenuItem')[0].props.onPress());
    act(() => all(r, 'MenuItem')[1].props.onPress());
    expect(onFind).toHaveBeenCalledOnce();
    expect(onJumpToTurn).toHaveBeenCalledOnce();
  });

  it('offers no search without a thread and no delete where it cannot delete', () => {
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} />);
    expect(labels(r)).toEqual([
      'chatTopToolbar.showPanel',
      'chatTopToolbar.usage',
      'chat.exportMarkdown',
    ]);
  });

  it('opens usage and context in the panel', () => {
    ui.rightPanel = null;
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} />);
    act(() => all(r, 'MenuItem')[1].props.onPress());
    expect(ui.rightPanel).toBe('credits');
    ui.rightPanel = null;
  });

  it('shows the workspace — the gallery when the newest file is an image — and hides it again', () => {
    ui.rightPanel = null;
    ui.canvasArtifacts = [{ type: 'code' }, { type: 'image' }];
    let r = render(<ChatTopToolbarActions onExport={vi.fn()} />);
    act(() => all(r, 'MenuItem')[0].props.onPress());
    expect(ui.rightPanel).toBe('gallery');

    act(() => renderer?.unmount());
    r = render(<ChatTopToolbarActions onExport={vi.fn()} />);
    expect(labels(r)[0]).toBe('chatTopToolbar.hidePanel');
    act(() => all(r, 'MenuItem')[0].props.onPress());
    expect(ui.rightPanel).toBeNull();
    ui.canvasArtifacts = [];
  });

  it('never offers a share it could not honour', () => {
    const r = render(
      <ChatTopToolbarActions onSearch={vi.fn()} onExport={vi.fn()} onDelete={vi.fn()} />,
    );
    expect(labels(r).some((label) => /shar/i.test(label))).toBe(false);
  });

  it('offers sharing and ending the link when the screen can share', () => {
    const r = render(
      <ChatTopToolbarActions onShare={vi.fn()} onStopSharing={vi.fn()} onExport={vi.fn()} />,
    );
    expect(labels(r)).toEqual([
      'chatTopToolbar.showPanel',
      'chatTopToolbar.usage',
      'chatTopToolbar.share',
      'chatTopToolbar.stopSharing',
      'chat.exportMarkdown',
    ]);
    expect(all(r, 'Button').map((node) => node.props.accessibilityLabel)).toContain(
      'chatTopToolbar.share',
    );
  });

  it('mints one link per press, however fast the second press comes', async () => {
    let release: () => void = () => {};
    const onShare = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const r = render(<ChatTopToolbarActions onShare={onShare} onExport={vi.fn()} />);
    const item = all(r, 'Button').find(
      (node) => node.props.accessibilityLabel === 'chatTopToolbar.share',
    );
    await act(async () => {
      item?.props.onPress();
      item?.props.onPress();
    });
    expect(onShare).toHaveBeenCalledOnce();
    await act(async () => release());
    await act(async () => item?.props.onPress());
    expect(onShare).toHaveBeenCalledTimes(2);
  });

  it('runs the matching handler', () => {
    const onDelete = vi.fn();
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} onDelete={onDelete} />);
    act(() => all(r, 'MenuItem')[3].props.onPress());
    expect(onDelete).toHaveBeenCalledOnce();
  });
});

describe('ChatTopToolbarActions — clear and terminal', () => {
  const item = (r: ReactTestRenderer, label: string) =>
    all(r, 'MenuItem').find((node) => node.props.children === label);

  it('offers "Clear conversation" and the agent terminal only when the screen can do them', () => {
    let r = render(<ChatTopToolbarActions onExport={vi.fn()} />);
    expect(item(r, 'chatTopToolbar.clearConversation')).toBeUndefined();
    expect(item(r, 'chatTopToolbar.agentTerminal')).toBeUndefined();
    act(() => renderer?.unmount());

    r = render(
      <ChatTopToolbarActions
        onExport={vi.fn()}
        onClear={vi.fn(async () => true)}
        onOpenTerminal={vi.fn()}
      />,
    );
    expect(item(r, 'chatTopToolbar.clearConversation')?.props.tone).toBe('danger');
    expect(item(r, 'chatTopToolbar.agentTerminal')).toBeDefined();
  });

  it('asks before clearing, and clears only on a yes', async () => {
    const onClear = vi.fn(async () => true);
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} onClear={onClear} />);

    surfaces.confirm.mockResolvedValueOnce(false);
    await act(async () => item(r, 'chatTopToolbar.clearConversation')?.props.onPress());
    expect(surfaces.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'chatTopToolbar.clearConfirmTitle', destructive: true }),
    );
    expect(onClear).not.toHaveBeenCalled();

    surfaces.confirm.mockResolvedValueOnce(true);
    await act(async () => item(r, 'chatTopToolbar.clearConversation')?.props.onPress());
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('starts one clear at a time', async () => {
    let finish: (value: boolean) => void = () => {};
    const onClear = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    surfaces.confirm.mockResolvedValue(true);
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} onClear={onClear} />);
    await act(async () => {
      item(r, 'chatTopToolbar.clearConversation')?.props.onPress();
      item(r, 'chatTopToolbar.clearConversation')?.props.onPress();
    });
    expect(onClear).toHaveBeenCalledOnce();
    await act(async () => finish(true));
  });

  it('opens the terminal through the screen', () => {
    const onOpenTerminal = vi.fn();
    const r = render(<ChatTopToolbarActions onExport={vi.fn()} onOpenTerminal={onOpenTerminal} />);
    act(() => item(r, 'chatTopToolbar.agentTerminal')?.props.onPress());
    expect(onOpenTerminal).toHaveBeenCalledOnce();
  });
});

describe('ShellTopToolbar', () => {
  const baseShell = {
    compact: false,
    navCollapsed: false,
    hasNav: true,
    hasPanel: true,
    openNav: vi.fn(),
    openPanel: vi.fn(),
    panelLabel: 'Code',
    panelIcon: () => null,
    labels: { openNavigation: 'Open navigation', openPanel: (p: string) => `Open ${p}` },
  };
  const items = (r: ReactTestRenderer) =>
    all(r, 'Button').map((item) => item.props.accessibilityLabel as string);

  it('is the page’s title and back alone on a wide screen', () => {
    shell.value = baseShell;
    const onBack = vi.fn();
    const r = render(<ShellTopToolbar title="Skills" onBack={onBack} />);
    const topToolbar = all(r, 'TopToolbar')[0];
    expect(topToolbar.props.title).toBe('Skills');
    expect(topToolbar.props.onBack).toBe(onBack);
    expect(items(r)).toEqual([]);
  });

  it('carries the nav menu and the panel button on a phone', () => {
    shell.value = { ...baseShell, compact: true, navCollapsed: true };
    const r = render(<ShellTopToolbar title="Skills" />);
    expect(items(r)).toEqual(['Open navigation', 'Open Code']);
    act(() => all(r, 'Button')[0].props.onPress());
    expect(baseShell.openNav).toHaveBeenCalled();
  });

  it('keeps the page’s own actions before the panel button', () => {
    shell.value = { ...baseShell, compact: true };
    const r = render(<ShellTopToolbar title="Skills" actions={<ButtonStub label="Create" />} />);
    expect(items(r)).toEqual(['Create', 'Open Code']);
  });

  it('uses Bloom’s Back to open the drawer on a compact chat and keeps its menu last', () => {
    shell.value = { ...baseShell, compact: true, navCollapsed: true, actionsCompact: true };
    const onBack = vi.fn();
    const r = render(
      <ShellTopToolbar
        title="Pepe"
        titleLayout="stacked"
        titleAlign="center"
        titleAppearance="capsule"
        navigationButton="back"
        onBack={onBack}
        actions={<ButtonStub label="More options" />}
      />,
    );
    const topToolbar = all(r, 'TopToolbar')[0];
    expect(topToolbar.props.presentation).toBeUndefined();
    expect(topToolbar.props.scrim).toBeUndefined();
    expect(topToolbar.props).toMatchObject({
      backLabel: 'Open navigation',
      placement: 'inline',
      titleLayout: 'stacked',
      titleAlign: 'center',
      titleAppearance: 'capsule',
    });
    expect(items(r)).toEqual(['More options']);
    act(() => topToolbar.props.onBack());
    expect(baseShell.openNav).toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });
});

function ButtonStub({ label }: { label: string }) {
  return React.createElement('Button', { accessibilityLabel: label });
}
