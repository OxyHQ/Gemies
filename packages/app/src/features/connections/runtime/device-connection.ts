import apiClient, { getApiSessionOwner, isCurrentApiSession } from '@/shared/api/client';
import { errorStatus } from '@/shared/api/error-utils';
import { API_ROUTES } from '@/shared/api/routes';
import { AppState } from 'react-native';
import { describeDevice, executeOnDevice, nativeDevice, systemAccess } from './device-hardware';
import {
  mayExecute,
  type ConnectedDevice,
  type DeviceAction,
  type DeviceGrants,
  type LocalDevice,
} from '../model/device-types';

const routes = API_ROUTES.devices;
const localDevices = new Map<string, LocalDevice | null>();
const listeners = new Set<(account: string) => void>();
const mutations = new Set<string>();
const secureKey = (account: string) =>
  'gemies.device.' + Array.from(account, (c) => c.codePointAt(0)?.toString(16)).join('_');
const headers = (local: LocalDevice) => ({ 'X-Gemies-Device-Key': local.credential });

function activeSession(account: string) {
  const session = getApiSessionOwner();
  if (!session || session.userId !== account) throw Error('session_changed');
  return session;
}
export function onDeviceChange(account: string, callback: () => void) {
  const listener = (owner: string) => {
    if (owner === account) callback();
  };
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export async function readLocalDevice(account: string): Promise<LocalDevice | null> {
  if (!nativeDevice) return null;
  if (!localDevices.has(account)) {
    const storage = await import('expo-secure-store');
    const raw = await storage.getItemAsync(secureKey(account));
    if (!localDevices.has(account)) localDevices.set(account, raw ? JSON.parse(raw) : null);
  }
  return localDevices.get(account) ?? null;
}
async function store(account: string, local: LocalDevice | null) {
  const storage = await import('expo-secure-store');
  localDevices.set(account, local);
  for (const listener of listeners) listener(account);
  if (!local) return storage.deleteItemAsync(secureKey(account));
  return storage.setItemAsync(secureKey(account), JSON.stringify(local), {
    keychainAccessible: storage.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}
async function modify<T>(account: string, work: () => Promise<T>) {
  if (mutations.has(account)) throw Error('busy');
  mutations.add(account);
  try {
    return await work();
  } finally {
    mutations.delete(account);
  }
}

export async function listDevices(account: string) {
  const session = activeSession(account);
  const local = await readLocalDevice(account);
  if (!isCurrentApiSession(session)) throw Error('session_changed');
  const { data } = await apiClient.get<{ devices: ConnectedDevice[] }>(routes.list);
  if (!isCurrentApiSession(session)) throw Error('session_changed');
  // A phone with no grants never polls. Reconcile a remote unlink when its owner opens Settings.
  if (
    local?.linked &&
    localDevices.get(account) === local &&
    !mutations.has(account) &&
    !data.devices.some((device) => device.id === local.id)
  )
    await store(account, null);
  return data.devices;
}
export function connectPhone(account: string) {
  return modify(account, async () => {
    if (!nativeDevice) throw Error('unavailable');
    const session = activeSession(account);
    let local = await readLocalDevice(account);
    if (!local) {
      const crypto = await import('expo-crypto');
      local = {
        id: crypto.randomUUID(),
        credential: Array.from(await crypto.getRandomBytesAsync(32), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
        linked: false,
        agentIds: [],
        capabilities: [],
      };
      // Retrying an interrupted registration uses the same id and proof.
      await store(account, local);
    }
    const description = await describeDevice();
    if (!isCurrentApiSession(session)) throw Error('session_changed');
    const { data } = await apiClient.post<{ device: ConnectedDevice }>(
      routes.list,
      {
        id: local.id,
        credential: local.credential,
        ...description,
        capabilities: [],
      },
      { headers: headers(local) },
    );
    await store(account, { ...local, linked: true });
    return data.device;
  });
}
export function updateAccess(account: string, grants: DeviceGrants) {
  return modify(account, async () => {
    const session = activeSession(account);
    const local = await readLocalDevice(account);
    if (!local?.linked) throw Error('disconnected');
    // Revocation applies locally even when the update cannot reach the server.
    await store(account, {
      ...local,
      agentIds: local.agentIds.filter((id) => grants.agentIds.includes(id)),
      capabilities: local.capabilities.filter((id) => grants.capabilities.includes(id)),
    });
    if (!isCurrentApiSession(session)) throw Error('session_changed');
    const { data } = await apiClient.patch<{ device: ConnectedDevice }>(
      routes.one(local.id),
      grants,
      { headers: headers(local) },
    );
    await store(account, {
      ...local,
      agentIds: data.device.agentIds,
      capabilities: data.device.capabilities,
    });
    return data.device;
  });
}

export function disconnectDevice(account: string, id: string) {
  return modify(account, async () => {
    const session = activeSession(account);
    const local = await readLocalDevice(account);
    if (local?.id === id)
      await store(account, { ...local, linked: false, capabilities: [], agentIds: [] });
    if (!isCurrentApiSession(session)) throw Error('session_changed');
    try {
      await apiClient.delete(routes.one(id));
    } catch (error) {
      if (errorStatus(error) !== 404) throw error;
    }
    if (local?.id === id) await store(account, null);
  });
}

/** One outstanding claim per foreground installation. Reopening a dialer or composer must never be retried. */
export function serveDevice(account: string): () => void {
  let closed = false;
  let running = false;
  let wakeAgain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 2500;
  let blocked = false;
  let request: AbortController | undefined;
  let pending: {
    local: LocalDevice;
    action: DeviceAction;
    response: { ok: boolean; result?: unknown };
  } | null = null;
  const active = () =>
    !closed && AppState.currentState === 'active' && getApiSessionOwner()?.userId === account;
  const wake = () => {
    clearTimeout(timer);
    delay = 2500;
    if (running) wakeAgain = true;
    else if (active() && !blocked) timer = setTimeout(step, 0);
  };
  async function step() {
    if (running || !active() || blocked) return;
    running = true;
    let shouldPoll = false;
    try {
      const session = activeSession(account);
      const local = await readLocalDevice(account);
      if (!local?.linked || !active() || !isCurrentApiSession(session)) return;
      if (!pending && (local.agentIds.length === 0 || local.capabilities.length === 0)) return;
      shouldPoll = true;
      request = new AbortController();
      const options = { headers: headers(local), signal: request.signal };
      if (!pending) {
        const { data } = await apiClient.post<{ action: DeviceAction | null }>(
          routes.next(local.id),
          {},
          options,
        );
        if (!data.action) {
          delay = Math.min(Math.max(2500, delay * 1.5), 12_000);
          return;
        }
        if (!active() || !isCurrentApiSession(session)) return;
        const action = data.action;
        const authorize = () => {
          const grants = localDevices.get(account);
          if (
            !active() ||
            !isCurrentApiSession(session) ||
            grants?.id !== local.id ||
            !mayExecute(grants ?? null, action)
          )
            throw Error('access_revoked');
        };
        let response: { ok: boolean; result?: unknown };
        try {
          authorize();
          const result = await executeOnDevice(action, authorize);
          response = { ok: true, result };
        } catch (error) {
          const code = error instanceof Error ? error.message : '';
          response = {
            ok: false,
            result: {
              error: ['invalid_input', 'permission_denied', 'access_revoked'].includes(code)
                ? code
                : 'unavailable',
            },
          };
        }
        pending = { local, action, response };
      }
      if (!isCurrentApiSession(session) || closed || pending.local.id !== local.id) {
        pending = null;
        return;
      }
      const delivery = pending;
      // Avoid transferring private results obtained before a permission or agent was revoked.
      if (
        delivery.response.ok &&
        !['calls', 'messages'].includes(delivery.action.capability) &&
        (!active() || !(await systemAccess(delivery.action.capability)))
      ) {
        delivery.response = { ok: false, result: { error: 'permission_denied' } };
      }
      if (closed || !isCurrentApiSession(session)) return;
      if (delivery.response.ok && !mayExecute(localDevices.get(account) ?? null, delivery.action)) {
        delivery.response = { ok: false, result: { error: 'access_revoked' } };
      }
      await apiClient.post(routes.result(local.id, delivery.action.id), delivery.response, options);
      pending = null;
      delay = 2500;
    } catch (error) {
      if (closed || getApiSessionOwner()?.userId !== account) return;
      const status = errorStatus(error);
      if (status === 401 || status === 403 || status === 404) {
        blocked = true;
        pending = null;
        if ((status === 403 || status === 404) && !mutations.has(account))
          await store(account, null);
      } else if (pending && (status === 409 || status === 410)) {
        pending = null; // Lease expired. Never run the action again.
      } else {
        delay = Math.min(delay * 2, 30_000);
      }
    } finally {
      running = false;
      request = undefined;
      const local = localDevices.get(account);
      if (wakeAgain) {
        wakeAgain = false;
        wake();
      } else if (
        shouldPoll &&
        active() &&
        !blocked &&
        (pending || (local?.agentIds.length && local.capabilities.length))
      )
        timer = setTimeout(step, delay);
    }
  }
  const changed = (owner: string) => {
    if (owner === account) {
      blocked = false;
      wake();
    }
  };
  listeners.add(changed);
  const subscription = AppState.addEventListener('change', wake);
  wake();
  return () => {
    closed = true;
    clearTimeout(timer);
    request?.abort();
    pending = null;
    listeners.delete(changed);
    subscription.remove();
  };
}
