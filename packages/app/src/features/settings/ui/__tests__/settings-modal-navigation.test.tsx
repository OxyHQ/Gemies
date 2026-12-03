import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  authenticated: true,
  props: null as any,
  committed: null as any,
  opens: [] as any[],
  close: vi.fn(),
  renderExternalAgents: vi.fn(() => null),
}));
vi.mock('@/shared/ui/skeletons/settings-skeleton', () => ({ SettingsRowsSkeleton: () => null }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ isAuthenticated: state.authenticated }),
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/settings/ui/settings-icons', () => ({ settingsIcons: {} }));
vi.mock('@oxy.so/bloom/dialog', () => {
  const control = {
    open: () =>
      state.opens.push({
        page: state.committed.page,
        initialView: state.committed.initialView,
      }),
    close: state.close,
  };
  return { useDialogControl: () => control };
});
vi.mock('@oxy.so/bloom/settings-modal/modal', async () => {
  const { useLayoutEffect } = await import('react');
  return {
    SettingsModal: (props: any) => {
      state.props = props;
      useLayoutEffect(() => {
        state.committed = props;
      });
      return null;
    },
  };
});
vi.mock('@/features/connections/ui/devices-section', () => ({ DevicesSection: () => null }));
vi.mock('@/features/settings/ui/general-section', () => ({
  GeneralSection: () => null,
}));
vi.mock('@/features/settings/ui/storage-section', () => ({
  StorageSection: () => null,
}));
vi.mock('@/features/settings/ui/personalization-section', () => ({
  PersonalizationSection: () => null,
}));
vi.mock('@/features/settings/ui/external-agents-section', () => ({
  ExternalAgentsSection: state.renderExternalAgents,
}));
vi.mock('@/features/settings/ui/connectors-section', () => ({
  ConnectorsSection: () => null,
}));
vi.mock('@/features/settings/ui/accounts-section', () => ({
  AccountsSection: () => null,
}));
vi.mock('@/features/settings/ui/local-models-section', () => ({
  LocalModelsSection: () => null,
}));
vi.mock('@/features/settings/ui/billing-section', () => ({
  BillingSection: () => null,
}));
vi.mock('@/features/settings/ui/usage-section', () => ({
  UsageSection: () => null,
}));
vi.mock('@/features/settings/ui/security-section', () => ({
  SecuritySection: () => null,
}));
vi.mock('@/features/settings/ui/memory-section', () => ({
  MemorySection: () => null,
}));
vi.mock('@/features/settings/ui/skills-section', () => ({ SkillsSection: () => null }));
vi.mock('@/features/settings/ui/writing-style-section', () => ({
  WritingStyleSection: () => null,
}));
vi.mock('@/features/settings/ui/agent-attention-section', () => ({
  AgentAttentionSection: () => null,
}));
vi.mock('@/features/settings/ui/agent-memory-section', () => ({
  AgentMemorySection: () => null,
}));
vi.mock('@/features/settings/ui/proactive-section', () => ({
  ProactiveSection: () => null,
}));

import { AliaSettingsProvider } from '@/features/settings/ui/alia-settings';
import { useAliaSettings, type AliaSettingsActions } from '@/features/settings/ui/settings-context';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
let actions: AliaSettingsActions;
function Harness() {
  actions = useAliaSettings();
  return null;
}
beforeEach(() => {
  state.authenticated = true;
  state.opens = [];
  state.props = null;
  state.committed = null;
  state.close.mockClear();
  state.renderExternalAgents.mockClear();
});
afterEach(() => act(() => renderer?.unmount()));
function mount() {
  act(() => {
    renderer = create(
      <AliaSettingsProvider>
        <Harness />
      </AliaSettingsProvider>,
    );
  });
}
async function openSettings(page?: string, params?: Record<string, string>) {
  act(() => actions.open(page, params));
  await act(() => vi.dynamicImportSettled());
}

it('keeps the dialog off the initial render', () => {
  mount();
  expect(state.props).toBeNull();
  expect(state.opens).toHaveLength(0);
});

it('honours a close during the first open before the dialog module is ready', async () => {
  mount();
  act(() => {
    actions.open();
    actions.close();
  });
  await act(() => vi.dynamicImportSettled());
  expect(state.opens).toHaveLength(0);
  await openSettings('general');
  expect(state.opens).toHaveLength(1);
});

it('commits compact page mode before first deep link and every reopen', async () => {
  mount();
  await openSettings();
  expect(state.opens.at(-1)).toEqual({
    page: 'general',
    initialView: 'navigation',
  });
  await openSettings('external-agents');
  expect(state.opens.at(-1)).toEqual({ page: 'external-agents', initialView: 'page' });
  act(() => actions.close());
  await openSettings();
  await openSettings('external-agents');
  expect(state.opens.at(-1)).toEqual({ page: 'external-agents', initialView: 'page' });
});
it('does not expose private sections or deep links to a signed-out account', async () => {
  state.authenticated = false;
  mount();
  await openSettings('external-agents');
  expect(state.props.pages['external-agents']).toBeUndefined();
  expect(state.props.pages.connectors).toBeUndefined();
  expect(state.opens.at(-1).page).toBe('general');
});
it('retains the parameters a deep link opened a page with', async () => {
  mount();
  await openSettings('skills', { id: 'pdf-forms' });
  expect(actions.params).toEqual({ id: 'pdf-forms' });
});
it('hands off SDK surfaces only after modal exit completes', async () => {
  mount();
  await openSettings();
  const account = vi.fn();
  act(() => actions.afterClose(account));
  expect(state.close).toHaveBeenCalledOnce();
  expect(account).not.toHaveBeenCalled();
  act(() => state.props.onClose());
  expect(account).toHaveBeenCalledOnce();
  act(() => state.props.onClose());
  expect(account).toHaveBeenCalledOnce();
});

it('opens every registered page in its original navigation group', async () => {
  mount();
  await openSettings('devices');
  expect(
    state.props.groups.map((group: { items: { page: string }[] }) =>
      group.items.map((item) => item.page),
    ),
  ).toEqual([
    ['general', 'usage', 'limits', 'connectors', 'accounts', 'storage', 'security'],
    ['personalization', 'memory', 'proactive', 'skills', 'writing-style'],
    ['external-agents'],
    ['devices', 'local-models'],
  ]);
  expect(state.props.page).toBe('devices');
});

it('loads the requested detail when its page is presented', async () => {
  mount();
  await openSettings();
  expect(state.renderExternalAgents).not.toHaveBeenCalled();
  const detail = state.props.pages['external-agents'].content;
  act(() => renderer?.update(detail));
  await act(() => vi.dynamicImportSettled());
  expect(state.renderExternalAgents).toHaveBeenCalled();
});
