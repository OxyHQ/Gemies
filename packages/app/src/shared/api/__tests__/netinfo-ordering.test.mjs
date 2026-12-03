import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import State from '@react-native-community/netinfo/src/internal/state';
import configuration from '@react-native-community/netinfo/src/internal/defaultConfiguration';

// Drive the same NetInfo state machine Metro ships to the device. Only the
// asynchronous native bridge is replaced so a test can choose delivery order.
const bridge = vi.hoisted(() => ({
  getCurrentState: vi.fn(),
  eventEmitter: { addListener: vi.fn() },
}));
vi.mock('@react-native-community/netinfo/src/internal/nativeInterface', () => ({
  default: bridge,
}));

const wifi = { type: 'wifi', isConnected: true, isInternetReachable: true, details: {} };
const none = { type: 'none', isConnected: false, isInternetReachable: false, details: null };
const unknown = { type: 'unknown', isConnected: null, isInternetReachable: null, details: null };

describe('Android network snapshots and events', () => {
  let snapshot;
  let publish;
  let state;

  beforeEach(() => {
    vi.resetAllMocks();
    snapshot = Promise.withResolvers();
    bridge.getCurrentState.mockReturnValue(snapshot.promise);
    bridge.eventEmitter.addListener.mockImplementation((_name, listener) => {
      publish = listener;
      return { remove: vi.fn() };
    });
    state = new State(configuration);
  });
  afterEach(() => state.tearDown());

  it('keeps the Wi-Fi event when an older startup snapshot arrives afterward', async () => {
    const consumer = vi.fn();
    state.add(consumer);
    const initial = state.latest();
    const refresh = state._fetchCurrentState();
    publish(wifi);
    snapshot.resolve(none);

    expect(await initial).toEqual(wifi);
    expect(await refresh).toEqual(wifi);
    expect(await state.latest()).toEqual(wifi);
    expect(consumer.mock.calls).toEqual([[wifi]]);
    expect(bridge.getCurrentState).toHaveBeenCalledTimes(1);
  });

  it('keeps unknown distinct from a real loss and follows recovery', async () => {
    const consumer = vi.fn();
    state.add(consumer);
    snapshot.resolve(unknown);
    expect(await state.latest()).toEqual(unknown);
    publish(none);
    expect(consumer).toHaveBeenLastCalledWith(none);
    publish(wifi);
    expect(consumer).toHaveBeenLastCalledWith(wifi);
  });

  it('does not send a late initial reading to a removed subscriber', async () => {
    const removed = vi.fn();
    const current = vi.fn();
    state.add(removed);
    state.add(current);
    state.remove(removed);
    snapshot.resolve(wifi);
    await state.latest();
    expect(removed).not.toHaveBeenCalled();
    expect(current.mock.calls).toEqual([[wifi]]);
  });

  it('does not restart monitoring after teardown or overwrite the default network with an interface read', async () => {
    const consumer = vi.fn();
    state.add(consumer);
    publish(wifi);
    bridge.getCurrentState.mockResolvedValueOnce(none);
    expect(await state.latest('cellular')).toEqual(none);
    expect(consumer.mock.calls).toEqual([[wifi]]);
    const pending = state._fetchCurrentState();
    state.tearDown();
    snapshot.resolve(none);
    expect(await pending).toEqual(wifi);
    expect(await state.latest()).toEqual(wifi);
    expect(consumer.mock.calls).toEqual([[wifi]]);
  });
});
