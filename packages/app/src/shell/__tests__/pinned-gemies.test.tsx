import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { PinnedGemies, type PinnedGemieItem } from '../pinned-gemies';

vi.mock('@oxy.so/bloom/sidebar', async () => {
  const { createElement } = await import('react');
  return {
    SidebarSection: ({ children, ...props }: React.PropsWithChildren<{ title: string }>) =>
      createElement('SidebarSection', props, children),
  };
});
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  return {
    ...(await import('@/shared/testing/style-stubs')).reactNativeStyles,
    View: ({ children, ...props }: React.PropsWithChildren) =>
      createElement('View', props, children),
  };
});

vi.mock('@gemies/sdk', async () => {
  const { createElement } = await import('react');
  return { AliaLightMark: (props: object) => createElement('AliaLightMark', props) };
});
vi.mock('@oxy.so/bloom/agent-avatar', async () => {
  const { createElement } = await import('react');
  return {
    AgentAvatar: (props: object) => createElement('AgentAvatar', props),
    AgentAvatarSelection: (props: object) => createElement('AgentAvatarSelection', props),
  };
});
vi.mock('@oxy.so/bloom/avatar', async () => {
  const { createElement } = await import('react');
  return { AvatarSelection: (props: object) => createElement('AvatarSelection', props) };
});
vi.mock('@oxy.so/bloom/button', async () => {
  const { createElement } = await import('react');
  return {
    Button: ({ children, ...props }: { children: (foreground: string) => React.ReactNode }) =>
      createElement('Button', props, children('#333')),
  };
});
vi.mock('@oxy.so/bloom/typography', async () => {
  const { createElement } = await import('react');
  return {
    Text: ({ children, ...props }: React.PropsWithChildren) =>
      createElement('Text', props, children),
  };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('omits the entire shortcut section with no pinned Gemies', () => {
  act(() => {
    renderer = create(<PinnedGemies items={[]} label="Pinned Gemies" onOpen={vi.fn()} />);
  });
  expect(renderer?.toJSON()).toBeNull();
});

it('shows the first six pinned Gemies in order and opens the selected shortcut by id', () => {
  const items: PinnedGemieItem[] = Array.from({ length: 7 }, (_, index) => ({
    id: `id-${index}`,
    name: `Gemie ${index}`,
    ...(index === 0 ? { isAlia: true as const } : { character: { preset: 'blue_beret' as const } }),
    selected: index === 1,
  }));
  const open = vi.fn();
  act(() => {
    renderer = create(<PinnedGemies items={items} label="Pinned Gemies" onOpen={open} />);
  });
  if (!renderer) throw new Error('The pin grid did not render');
  const tiles = renderer.root.findAll((node) => node.type === ('Button' as never));
  expect(tiles.map((tile) => tile.props.accessibilityLabel)).toEqual(
    items.slice(0, 6).map((item) => item.name),
  );
  expect(renderer.root.findByType('SidebarSection' as never).props.title).toBe('Pinned Gemies');
  expect(tiles[1].props['aria-current']).toBe('page');
  expect(tiles[2].props['aria-current']).toBeUndefined();
  expect(tiles[2].findAllByType('AgentAvatarSelection' as never)).toHaveLength(0);
  act(() => tiles[2].props.onPress());
  expect(open).toHaveBeenCalledExactlyOnceWith('id-2');
  const portraits = renderer.root.findAll(
    (node) => node.type === ('AliaLightMark' as never) || node.type === ('AgentAvatar' as never),
  );
  expect(portraits.map((portrait) => portrait.props.size)).toEqual(Array(6).fill(48));
  expect(portraits.every((portrait) => !portrait.props.portrait)).toBe(true);
});

it('checks a pinned Gemie by its tree key and stops shortcut navigation while selecting', () => {
  const items: PinnedGemieItem[] = [
    {
      id: 'a1',
      name: 'Pepe',
      character: { preset: 'blue_beret' },
      selected: true,
      selectionKey: 'agent:a1',
    },
  ];
  const onOpen = vi.fn();
  const setChecked = vi.fn();
  const render = (selectedKeys: ReadonlySet<string>) => (
    <PinnedGemies
      items={items}
      label="Pinned Gemies"
      onOpen={onOpen}
      selection={{ selectable: new Set(['agent:a1']), selectedKeys, setChecked }}
    />
  );
  act(() => {
    renderer = create(render(new Set()));
  });
  const tile = () => renderer!.root.findByType('Button' as never);
  expect(tile().props.pressed).toBeUndefined();
  act(() => tile().props.onLongPress());
  expect(setChecked).toHaveBeenLastCalledWith('agent:a1', true);
  act(() => renderer!.update(render(new Set(['another-chat']))));
  expect(tile().props.pressed).toBe(false);
  expect(tile().findByType('AgentAvatar' as never)).toBeTruthy();
  expect(tile().findAllByType('AgentAvatarSelection' as never)).toHaveLength(0);
  expect(tile().props.onPress).toBeUndefined();
  act(() => tile().props.onPressedChange(true));
  expect(setChecked).toHaveBeenLastCalledWith('agent:a1', true);
  expect(onOpen).not.toHaveBeenCalled();
  act(() => renderer!.update(render(new Set(['agent:a1', 'another-chat']))));
  expect(tile().props.pressed).toBe(true);
  expect(tile().findByType('AgentAvatarSelection' as never).props.checked).toBe(true);
  expect(tile().props['aria-current']).toBeUndefined();
  expect(tile().props.onPress).toBeUndefined();
  act(() => tile().props.onPressedChange(false));
  expect(setChecked).toHaveBeenLastCalledWith('agent:a1', false);
  expect(onOpen).not.toHaveBeenCalled();
});
