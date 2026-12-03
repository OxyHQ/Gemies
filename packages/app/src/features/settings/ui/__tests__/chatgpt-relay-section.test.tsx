import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/shared/i18n/locales/en.json';

/**
 * Settings › Connect external Gemie, ChatGPT (your computer) (ADR 0047): the option exists only
 * while the server says the relay is on; a card per connected computer carries its status, the
 * consent switch and Disconnect. The coding-agent cards are unchanged and never list a ChatGPT link.
 */

interface Row {
  key: string;
  label?: string;
  description?: string;
  control?: React.ReactElement<Record<string, never>>;
}
interface Section {
  key: string;
  label?: string;
  description?: string;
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
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key,
    locale: 'en',
  }),
}));
vi.mock('@oxy.so/bloom/settings-modal/pages', () => ({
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

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const COMMAND = 'npx -y @gemies/cli@latest connect ABCD-1234 --cli chatgpt';
const link = (agentId: string, cli: string, extra: Record<string, unknown> = {}) => ({
  agentId,
  cli,
  hostName: `host-${agentId}`,
  machineId: `m-${agentId}`,
  online: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  lastConnectedAt: null,
  ...extra,
});
const consent = (active: boolean) => ({ active, version: 'v1', at: '2026-12-02T10:00:00.000Z' });

let renderer: ReactTestRenderer | null = null;

function serve(enabled: boolean, agents: unknown[]) {
  mocks.get.mockResolvedValue({ data: { agents, chatgptRelay: { enabled } } });
}

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <ExternalAgentsSection />
      </QueryClientProvider>,
    );
  });
  await flush();
}

/** The query cache tells its readers on the next tick. */
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

const sections = () => mocks.sections as Section[];
const chatgpt = () => sections().find((section) => section.key === 'chatgpt');
const row = (key: string) => chatgpt()?.rows.find((candidate) => candidate.key === key);
const control = (key: string) => {
  const found = row(key)?.control;
  if (!found) throw new Error(`no control on ${key}`);
  return found as React.ReactElement<Record<string, (...args: never[]) => unknown>>;
};

beforeEach(() => {
  mocks.sections = [];
  mocks.post.mockResolvedValue({
    data: {
      code: 'ABCD-1234',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      prompt: COMMAND,
    },
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.clearAllMocks();
});

describe('the relay flag', () => {
  it('hides the option, its cards and its copy when the relay is off', async () => {
    serve(false, [link('a1', 'claude'), link('c1', 'chatgpt', { consent: consent(true) })]);
    await open();
    expect(chatgpt()).toBeUndefined();
    expect(
      JSON.stringify(sections().map((section) => section.rows.map((r) => r.key))),
    ).not.toContain('c1');
  });

  it('offers it when the relay is on, with the plain-language promise', async () => {
    serve(true, []);
    await open();
    expect(chatgpt()?.label).toBe('settings.connections.chatgpt.title');
    expect(chatgpt()?.description).toBe('settings.connections.chatgpt.description');
    expect(en.settings.connections.chatgpt.description).toBe(
      'Your own ChatGPT plan answers your own chats while the Gemies daemon runs on your computer. Nothing is shared with anyone else.',
    );
    expect(row('chatgpt-create')).toBeDefined();
    expect(row('chatgpt-command')).toBeUndefined();
  });
});

describe('connecting', () => {
  it('mints a chatgpt code, then shows the one-line command and its expiry', async () => {
    serve(true, []);
    await open();
    await act(async () => {
      await control('chatgpt-create').props.onPress?.();
    });
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith('/agents/external/pair', {
      locale: 'en',
      kind: 'chatgpt',
    });
    expect(mocks.copy).toHaveBeenCalledWith(COMMAND);
    expect(row('chatgpt-command')?.description).toBe(COMMAND);
    expect(row('chatgpt-code')?.label).toBe('ABCD-1234');
    expect(row('chatgpt-code')?.description).toContain(
      'settings.connections.externalAgents.codeHint',
    );
  });

  it('copies the command again from the copy button', async () => {
    serve(true, []);
    await open();
    await act(async () => {
      await control('chatgpt-create').props.onPress?.();
    });
    mocks.copy.mockClear();
    const buttons = control('chatgpt-code').props.children as unknown as React.ReactElement<{
      onPress: () => Promise<void>;
    }>[];
    await act(async () => {
      await buttons[0]!.props.onPress();
    });
    expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(COMMAND);
  });

  it('says so, and shows no command, when the code cannot be minted', async () => {
    serve(true, []);
    mocks.post.mockRejectedValue(new Error('404'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    await act(async () => {
      await control('chatgpt-create').props.onPress?.();
    });
    expect(mocks.toast.error).toHaveBeenCalledWith('settings.connections.chatgpt.createFailed');
    expect(row('chatgpt-command')).toBeUndefined();
  });
});

describe('a connected computer', () => {
  it('draws Connected or Offline, and keeps ChatGPT out of the gemie cards', async () => {
    serve(true, [
      link('a1', 'claude'),
      link('c1', 'chatgpt', { consent: consent(true) }),
      link('c2', 'chatgpt', { online: false, consent: consent(false) }),
    ]);
    await open();
    expect(row('c1-status')?.label).toBe('host-c1');
    expect(row('c1-status')?.description).toBe('settings.connections.chatgpt.connected');
    expect(row('c2-status')?.description).toBe('settings.connections.chatgpt.offline');
    const gemies = sections().find((section) => section.key === 'connected');
    expect(gemies?.rows.map((r) => r.key)).toEqual(['a1']);
  });

  it('explains what each state of the consent switch means', async () => {
    serve(true, [
      link('c1', 'chatgpt', { consent: consent(true) }),
      link('c2', 'chatgpt', { consent: consent(false) }),
      link('c3', 'chatgpt', { consent: null }),
    ]);
    await open();
    expect(control('c1-consent').props.checked).toBe(true);
    expect(row('c1-consent')?.description).toBe('settings.connections.chatgpt.consentOn');
    expect(control('c2-consent').props.checked).toBe(false);
    expect(row('c2-consent')?.description).toBe('settings.connections.chatgpt.consentOff');
    expect(control('c3-consent').props.checked).toBe(false);
    expect(en.settings.connections.chatgpt.consentOff).toContain('refuses ChatGPT turns');
    expect(en.settings.connections.chatgpt.consentOff).toContain('usual models');
  });

  it('turns consent off through the API and keeps the answer', async () => {
    serve(true, [link('c1', 'chatgpt', { consent: consent(true) })]);
    mocks.put.mockResolvedValue({ data: { consent: { ...consent(false), version: 'v2' } } });
    await open();
    await act(async () => {
      await control('c1-consent').props.onCheckedChange?.(false as never);
    });
    await flush();
    expect(mocks.put).toHaveBeenCalledExactlyOnceWith('/agents/external/c1/consent', {
      active: false,
    });
    expect(control('c1-consent').props.checked).toBe(false);
  });

  it('rolls the switch back and says so when the server refuses', async () => {
    serve(true, [link('c1', 'chatgpt', { consent: consent(false) })]);
    mocks.put.mockRejectedValue(new Error('404'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await open();
    await act(async () => {
      await control('c1-consent').props.onCheckedChange?.(true as never);
    });
    await flush();
    expect(mocks.toast.error).toHaveBeenCalledWith('settings.connections.chatgpt.consentFailed');
    expect(control('c1-consent').props.checked).toBe(false);
  });

  it('disconnects only after the confirm', async () => {
    serve(true, [link('c1', 'chatgpt', { consent: consent(true) })]);
    mocks.delete.mockResolvedValue({});
    await open();
    mocks.confirm.mockResolvedValueOnce(false);
    await act(async () => {
      await control('c1-status').props.onPress?.();
    });
    expect(mocks.delete).not.toHaveBeenCalled();

    mocks.confirm.mockResolvedValueOnce(true);
    await act(async () => {
      await control('c1-status').props.onPress?.();
    });
    await flush();
    expect(mocks.confirm.mock.calls[1]![0]).toMatchObject({
      description: 'settings.connections.chatgpt.disconnectConfirm',
      destructive: true,
    });
    expect(mocks.delete).toHaveBeenCalledExactlyOnceWith('/agents/external/c1');
    expect(row('c1-status')).toBeUndefined();
  });
});

describe('the coding agents', () => {
  it('keep their cards, with or without the relay', async () => {
    serve(false, [link('a1', 'codex')]);
    await open();
    const gemies = sections().find((section) => section.key === 'connected');
    expect(gemies?.rows.map((r) => r.key)).toEqual(['a1']);
    expect(gemies?.rows[0]?.label).toBe('Codex · host-a1');
  });
});
