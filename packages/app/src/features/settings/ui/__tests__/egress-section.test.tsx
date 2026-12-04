import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/shared/i18n/locales/en.json';
import es from '@/shared/i18n/locales/es.json';

/**
 * "Route traffic through this computer" (ADR 0053): off until the person switches it on, switched on
 * only after the consent is accepted, off at once, and absent on a server that does not offer it.
 */

interface Row {
  key: string;
  label?: string;
  description?: string;
  control?: React.ReactElement<{ children?: React.ReactNode }>;
}
interface Section {
  key: string;
  rows: Row[];
}

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  confirm: vi.fn(),
  copy: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  sections: [] as unknown[],
}));

vi.mock('@/shared/api/client', () => ({
  default: { get: mocks.get, post: mocks.post, put: mocks.put, delete: mocks.delete },
}));
vi.mock('@oxy.so/services/ui/client', () => ({ useOxy: () => ({ isAuthenticated: true }) }));
vi.mock('@oxy.so/bloom-data', () => ({
  useStore: () => ({}),
  withStore: (_store: unknown, run: () => void) => run(),
}));
vi.mock('@/shared/api/account-data', () => ({ refreshMyAgents: vi.fn() }));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key, locale: 'en' }),
}));
vi.mock('@oxy.so/bloom/settings-modal', () => ({
  SettingsProfilePage: ({ sections }: { sections: unknown[] }) => {
    mocks.sections = sections;
    return null;
  },
}));
vi.mock('@oxy.so/bloom/button', () => ({ Button: () => null }));
vi.mock('@oxy.so/bloom/switch', () => ({ Switch: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCopyLine', () => ({ RiFileCopyLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiAddLine', () => ({ RiAddLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiRefreshLine', () => ({ RiRefreshLine: () => null }));
vi.mock('@oxy.so/bloom/surfaces', () => ({ confirm: mocks.confirm }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: mocks.toast }));
vi.mock('expo-clipboard', () => ({ setStringAsync: mocks.copy }));
vi.mock('react-native', async () => ({
  ...(await import('@/shared/testing/style-stubs')).reactNativeStyles,
  View: () => null,
}));
vi.mock('@/features/connections/ui/new-session-dialog', () => ({ NewSessionDialog: () => null }));
vi.mock('@/shared/ui/skeletons', () => ({ SettingsRowsSkeleton: () => null }));

const { ExternalAgentsSection } = await import('../external-agents-section');
const { EGRESS_CONSENT_VERSION } = await import(
  '@/features/connections/runtime/use-external-agents'
);

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const computer = (computerId: string, over: Record<string, unknown> = {}) => ({
  computerId,
  hostName: `host-${computerId}`,
  networkOnly: false,
  agentIds: [computerId],
  online: true,
  allowedOnComputer: true,
  egress: { active: false, at: null },
  ...over,
});

let renderer: ReactTestRenderer | null = null;

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

const section = () => (mocks.sections as Section[]).find((s) => s.key === 'egress');
const row = (key: string) => section()?.rows.find((r) => r.key === key);

/** The switch of a computer's row: the last child of its controls. */
function switchOf(computerId: string) {
  const children = row(`egress-${computerId}`)?.control?.props.children as React.ReactElement<{
    checked?: boolean;
    onCheckedChange?: (active: boolean) => Promise<void>;
  }>[];
  return children[children.length - 1]!.props;
}

async function mount(computers: unknown[] | undefined) {
  mocks.get.mockResolvedValue({
    data: { agents: [], chatgptRelay: { enabled: false }, ...(computers ? { computers } : {}) },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <ExternalAgentsSection />
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 50 && mocks.sections.length === 0; i++) await flush();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sections = [];
  mocks.put.mockResolvedValue({ data: {} });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe('the routing section', () => {
  it('is absent on a server that does not offer it', async () => {
    await mount(undefined);
    expect(section()).toBeUndefined();
  });

  it('shows each computer off by default, with what stands in the way', async () => {
    await mount([
      computer('desk'),
      computer('pi', { allowedOnComputer: false }),
      computer('old', { online: false, allowedOnComputer: false }),
    ]);
    expect(switchOf('desk').checked).toBe(false);
    expect(row('egress-desk')?.description).toBe('settings.connections.egress.offReady');
    expect(row('egress-pi')?.description).toBe('settings.connections.egress.offNotAllowed');
    expect(row('egress-old')?.description).toBe('settings.connections.egress.offOffline');
  });

  it('sends nothing unless the consent is accepted', async () => {
    mocks.confirm.mockResolvedValue(false);
    await mount([computer('desk')]);
    await act(async () => switchOf('desk').onCheckedChange?.(true));
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'settings.connections.egress.consent' }),
    );
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('switches on with the consent version, and one computer at a time', async () => {
    mocks.confirm.mockResolvedValue(true);
    await mount([computer('desk'), computer('pi', { egress: { active: true, at: 'x' } })]);
    await act(async () => switchOf('desk').onCheckedChange?.(true));
    await flush();
    expect(mocks.put).toHaveBeenCalledWith('/agents/external/computers/desk/egress', {
      active: true,
      consentVersion: EGRESS_CONSENT_VERSION,
    });
    expect(switchOf('desk').checked).toBe(true);
    expect(switchOf('pi').checked).toBe(false);
  });

  it('switches off at once, without asking, and goes back if the server refuses', async () => {
    mocks.put.mockRejectedValue(new Error('no'));
    await mount([computer('desk', { egress: { active: true, at: 'x' } })]);
    await act(async () => switchOf('desk').onCheckedChange?.(false));
    await flush();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.put).toHaveBeenCalledWith('/agents/external/computers/desk/egress', {
      active: false,
    });
    expect(mocks.toast.error).toHaveBeenCalled();
    expect(switchOf('desk').checked).toBe(true);
  });

  it('says in plain words what it does, in both languages', () => {
    for (const locale of [en, es]) {
      const copy = locale.settings.connections.egress;
      expect(copy.consent.length).toBeGreaterThan(150);
    }
    expect(en.settings.connections.egress.consent).toMatch(/IP address/);
    expect(en.settings.connections.egress.consent).toMatch(/local network are blocked/);
    expect(en.settings.connections.egress.consent).toMatch(/switch it off at any time/);
  });
});
