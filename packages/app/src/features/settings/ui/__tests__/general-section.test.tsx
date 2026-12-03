import './bloom-language-native-mocks';
import { toElement } from '@oxy.so/bloom-language/core';
import { BloomThemeProvider } from '@oxy.so/bloom/theme';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralSettings, type GeneralSettingsProps } from '../GeneralSettings.bloom';

vi.mock('@oxy.so/bloom/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@oxy.so/bloom/settings-modal/rows', async (load) => ({
  ...(await load<typeof import('@oxy.so/bloom/settings-modal/rows')>()),
  SettingsSelect: 'select',
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let tree: ReactTestRenderer | undefined;
afterEach(() => act(() => tree?.unmount()));

it('keeps both preference bindings and the account-only controls when a guest signs in', () => {
  const props: GeneralSettingsProps = {
    appLabel: 'App',
    languageLabel: 'Language',
    languageDescription: 'Display language',
    languages: 'English',
    onLanguage: vi.fn(),
    appearance: {
      label: 'Appearance',
      value: 'system',
      choices: [{ label: 'Dark', value: 'dark' }],
    },
    onAppearance: vi.fn(),
    accent: { label: 'Color', value: 'brand', choices: [{ label: 'Blue', value: 'blue' }] },
    onAccent: vi.fn(),
    hapticsLabel: 'Haptics',
    hapticsDescription: null,
    hapticsControl: <input />,
    plan: null,
    limitsLabel: 'Limits',
    creditBalance: null,
    manageLimits: 'Manage',
    onLimits: vi.fn(),
    logoutLabel: 'Sign out',
    logoutControl: null,
  };
  const render = (settings: GeneralSettingsProps) => (
    <BloomThemeProvider mode="light">{toElement(GeneralSettings(settings))}</BloomThemeProvider>
  );
  act(() => {
    tree = create(render(props));
  });
  const [appearance, color] = tree!.root.findAllByType('select');
  expect([appearance?.props.value, color?.props.value]).toEqual(['system', 'brand']);
  act(() => {
    appearance?.props.onChange('dark');
    color?.props.onChange('blue');
  });
  expect(props.onAppearance).toHaveBeenCalledWith('dark');
  expect(props.onAccent).toHaveBeenCalledWith('blue');
  expect(tree!.root.findAllByType('input')).toHaveLength(1);
  expect(tree!.root.findAllByType('output')).toHaveLength(0);
  act(() => {
    tree!.update(
      render({
        ...props,
        plan: <output>Free plan</output>,
        logoutControl: <output>Sign out</output>,
      }),
    );
  });
  expect(tree!.root.findAllByType('output').map((slot) => slot.children)).toEqual([
    ['Free plan'],
    ['Sign out'],
  ]);
});
