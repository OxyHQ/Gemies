import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DeviceAction, LocalDevice } from '../../model/device-types';

const test = vi.hoisted(() => ({
  session: { userId: 'account', bindingRevision: 1, sessionEpoch: 1 },
  appState: 'active',
  stored: null as string | null,
  post: vi.fn(),
  patch: vi.fn(),
  execute: vi.fn(),
  access: vi.fn(),
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return test.appState;
    },
    addEventListener: () => ({ remove() {} }),
  },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async () => test.stored,
  setItemAsync: async (_: string, value: string) => {
    test.stored = value;
  },
  deleteItemAsync: async () => {
    test.stored = null;
  },
}));
vi.mock('@/shared/api/client', () => ({
  default: { post: test.post, patch: test.patch },
  getApiSessionOwner: () => test.session,
  isCurrentApiSession: (snapshot: unknown) => snapshot === test.session,
}));
vi.mock('../device-hardware', () => ({
  nativeDevice: true,
  systemAccess: test.access,
  executeOnDevice: test.execute,
}));

const paired: LocalDevice = {
  id: 'phone',
  credential: 'this-phone-only',
  linked: true,
  agentIds: ['pepe'],
  capabilities: ['contacts'],
};
const action: DeviceAction = {
  id: 'task',
  agentId: 'pepe',
  capability: 'contacts',
  input: { query: 'test' },
};
let close: (() => void) | undefined;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  test.session = { userId: 'account', bindingRevision: 1, sessionEpoch: 1 };
  test.appState = 'active';
  test.stored = JSON.stringify(paired);
  test.access.mockResolvedValue(true);
});
afterEach(() => {
  close?.();
  close = undefined;
  vi.useRealTimers();
});
async function start() {
  const { serveDevice } = await import('../device-connection');
  close = serveDevice('account');
  await vi.advanceTimersByTimeAsync(0);
}
it.each([
  null,
  { ...paired, linked: false },
  { ...paired, agentIds: [] },
  { ...paired, capabilities: [] },
])('makes no network claims without a linked phone and both grants', async (record) => {
  test.stored = record ? JSON.stringify(record) : null;
  await start();
  await vi.advanceTimersByTimeAsync(120000);
  expect(test.post).not.toHaveBeenCalled();
});
it('stays idle in the background', async () => {
  test.appState = 'background';
  await start();
  expect(test.post).not.toHaveBeenCalled();
});
it('rejects an action from another Gemie locally', async () => {
  test.post
    .mockResolvedValueOnce({ data: { action: { ...action, agentId: 'other' } } })
    .mockResolvedValueOnce({});
  await start();
  expect(test.execute).not.toHaveBeenCalled();
  expect(test.post).toHaveBeenLastCalledWith(
    '/devices/phone/actions/task/result',
    { ok: false, result: { error: 'access_revoked' } },
    expect.objectContaining({ headers: { 'X-Gemies-Device-Key': paired.credential } }),
  );
});
it('retries delivery, never the native action, when its acknowledgement is lost', async () => {
  test.post
    .mockResolvedValueOnce({ data: { action } })
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({});
  test.execute.mockImplementation(async (_action, authorize) => {
    authorize();
    return { contacts: [] };
  });
  await start();
  await vi.advanceTimersByTimeAsync(5000);
  expect(test.execute).toHaveBeenCalledTimes(1);
  expect(test.post.mock.calls.map(([path]) => path)).toEqual([
    '/devices/phone/next',
    '/devices/phone/actions/task/result',
    '/devices/phone/actions/task/result',
  ]);
});
it('withholds a result when OS access is revoked during a read', async () => {
  test.post.mockResolvedValueOnce({ data: { action } }).mockResolvedValueOnce({});
  test.execute.mockResolvedValueOnce({ contacts: ['private'] });
  test.access.mockResolvedValueOnce(false);
  await start();
  expect(test.post.mock.calls[1][1]).toEqual({ ok: false, result: { error: 'permission_denied' } });
});
it('stops claiming after a missing registration', async () => {
  test.post.mockRejectedValueOnce({ response: { status: 404 } });
  await start();
  await vi.advanceTimersByTimeAsync(120000);
  expect(test.post).toHaveBeenCalledTimes(1);
  expect(test.stored).toBeNull();
});
it('revokes a capability locally before an offline server update', async () => {
  test.patch.mockRejectedValueOnce(Error('offline'));
  const { updateAccess, readLocalDevice } = await import('../device-connection');
  await expect(updateAccess('account', { agentIds: ['pepe'], capabilities: [] })).rejects.toThrow(
    'offline',
  );
  expect((await readLocalDevice('account'))?.capabilities).toEqual([]);
  expect(JSON.parse(test.stored ?? '').capabilities).toEqual([]);
});
