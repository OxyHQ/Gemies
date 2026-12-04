import Module, { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Event = { id: string; muted: boolean; speaker?: boolean; canSwitch?: boolean };
const platform = vi.hoisted(() => ({
  addListener: vi.fn((_name: string, _listener: (event: Event) => void) => ({ remove: vi.fn() })),
  startCall: vi.fn(async () => {}),
  answerCall: vi.fn(async () => {}),
  endCall: vi.fn(async () => {}),
  setMuted: vi.fn(async () => {}),
  setSpeaker: vi.fn(async () => {}),
  playRingback: vi.fn(async () => {}),
}));
const fromModule = vi.hoisted(() => vi.fn());
const createRandomUuid = vi.hoisted(() => vi.fn());

vi.mock('expo', () => ({ requireNativeModule: () => platform }));
vi.mock('expo-asset', () => ({ Asset: { fromModule } }));
vi.mock('@/shared/platform/random-uuid', () => ({ createRandomUuid }));

import { systemCalls } from '../system-calls.native';

// Metro's static require returns a numeric asset id; the node runner has no asset loader.
const assetRequire = createRequire(import.meta.url);
const filename = assetRequire.resolve('@gemies/sdk/voice/ringback.wav');
const previousAsset = assetRequire.cache[filename];
beforeAll(() => {
  const asset = new Module(filename);
  asset.exports = 7;
  asset.loaded = true;
  assetRequire.cache[filename] = asset;
});
afterAll(() => {
  if (previousAsset) assetRequire.cache[filename] = previousAsset;
  else delete assetRequire.cache[filename];
});

beforeEach(() => {
  vi.clearAllMocks();
  createRandomUuid.mockReturnValue('call-1');
});
function open() {
  const onEnd = vi.fn();
  const onMute = vi.fn();
  const onAudioRoute = vi.fn();
  const handle = systemCalls.open('Pepe', { onEnd, onMute, onAudioRoute });
  return { handle, onEnd, onMute, onAudioRoute };
}
function event(name: string, id = 'call-1') {
  for (const [type, listener] of platform.addListener.mock.calls) {
    if (type === name) listener({ id, muted: true });
  }
}
function tone() {
  const download = Promise.withResolvers<void>();
  fromModule.mockReturnValue({
    localUri: 'file:///tone.wav',
    downloadAsync: () => download.promise,
  });
  return download;
}

describe('native outgoing ringback', () => {
  it('routes audio independently of mute and ignores route changes after hangup', async () => {
    const { handle, onAudioRoute, onMute } = open();
    await handle.ready;
    const listener = platform.addListener.mock.calls.find(([name]) => name === 'onAudioRoute')![1];
    const update = { id: 'call-1', speaker: false, canSwitch: true, muted: false };
    listener({ ...update, id: 'another call' });
    expect(onAudioRoute).not.toHaveBeenCalled();
    listener(update);
    expect(onAudioRoute).toHaveBeenLastCalledWith(false, true);
    handle.setSpeaker?.(true);
    expect(platform.setSpeaker).toHaveBeenCalledExactlyOnceWith('call-1', true);
    listener({ ...update, speaker: true });
    expect(onAudioRoute).toHaveBeenLastCalledWith(true, true);
    expect(onMute).not.toHaveBeenCalled();
    expect(platform.setMuted).not.toHaveBeenCalled();
    handle.end();
    listener(update);
    handle.setSpeaker?.(false);
    expect(onAudioRoute).toHaveBeenCalledTimes(2);
    expect(platform.setSpeaker).toHaveBeenCalledOnce();
  });

  it('plays the downloaded asset once while the outgoing call is ringing', async () => {
    const { handle } = open();
    await handle.ready;
    const download = tone();
    const playback = handle.playRingback?.();
    handle.playRingback?.();
    download.resolve();
    await playback;
    expect(fromModule).toHaveBeenCalledExactlyOnceWith(7);
    expect(platform.playRingback).toHaveBeenCalledExactlyOnceWith('call-1', 'file:///tone.wav');
    handle.end();
  });

  it.each(['answer', 'end', 'system end'] as const)(
    'drops a late asset after %s',
    async (action) => {
      const { handle, onEnd } = open();
      await handle.ready;
      const download = tone();
      const playback = handle.playRingback?.();
      if (action === 'system end') event('onEndCall');
      else handle[action]();
      download.resolve();
      await playback;
      expect(platform.playRingback).not.toHaveBeenCalled();
      expect(onEnd).toHaveBeenCalledTimes(action === 'system end' ? 1 : 0);
      handle.end();
    },
  );

  it.each(['asset resolution', 'download', 'playback'])(
    'keeps the call alive after failed %s',
    async (failure) => {
      const { handle, onEnd } = open();
      await handle.ready;
      const error = new Error('tone unavailable');
      const download = tone();
      if (failure === 'asset resolution')
        fromModule.mockImplementationOnce(() => {
          throw error;
        });
      if (failure === 'playback') platform.playRingback.mockRejectedValueOnce(error);
      const playback = handle.playRingback?.();
      if (failure === 'download') download.reject(error);
      else download.resolve();
      await playback;
      expect(onEnd).not.toHaveBeenCalled();
      expect(platform.endCall).not.toHaveBeenCalled();
      handle.answer();
      expect(platform.answerCall).toHaveBeenCalledExactlyOnceWith('call-1');
      handle.end();
    },
  );

  it('keeps the call alive when Metro throws before Expo can resolve the asset', async () => {
    const { handle, onEnd } = open();
    await handle.ready;
    const asset = assetRequire.cache[filename]!;
    const descriptor = Object.getOwnPropertyDescriptor(asset, 'exports')!;
    Object.defineProperty(asset, 'exports', {
      configurable: true,
      get() {
        throw new Error('Missing bundled asset');
      },
    });
    try {
      await handle.playRingback?.();
    } finally {
      Object.defineProperty(asset, 'exports', descriptor);
    }
    expect(fromModule).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    handle.answer();
    expect(platform.answerCall).toHaveBeenCalledOnce();
    handle.end();
  });

  it('releases listeners when the system fails before returning its start promise', async () => {
    platform.startCall.mockImplementationOnce(() => {
      throw new Error('Unable to start');
    });
    const { handle, onEnd } = open();
    await expect(handle.ready).rejects.toThrow('Unable to start');
    event('onEndCall');
    expect(onEnd).not.toHaveBeenCalled();
    for (const result of platform.addListener.mock.results)
      expect(result.value.remove).toHaveBeenCalledOnce();
    handle.end();
    expect(platform.endCall).toHaveBeenCalledOnce();
  });

  it('ignores other call ids, duplicate hangups and stale events after redial', async () => {
    const first = open();
    await first.handle.ready;
    event('onMuteCall', 'other');
    event('onEndCall', 'other');
    expect(first.onEnd).not.toHaveBeenCalled();
    expect(first.onMute).not.toHaveBeenCalled();
    event('onEndCall');
    expect(first.onEnd).toHaveBeenCalledOnce();
    expect(platform.endCall).toHaveBeenCalledOnce();
    for (const result of platform.addListener.mock.results)
      expect(result.value.remove).toHaveBeenCalledOnce();
    createRandomUuid.mockReturnValue('call-2');
    const second = open();
    await second.handle.ready;
    event('onMuteCall');
    event('onEndCall');
    first.handle.end();
    expect(first.onEnd).toHaveBeenCalledOnce();
    expect(first.onMute).not.toHaveBeenCalled();
    expect(second.onEnd).not.toHaveBeenCalled();
    expect(second.onMute).not.toHaveBeenCalled();
    event('onMuteCall', 'call-2');
    expect(second.onMute).toHaveBeenCalledExactlyOnceWith(true);
    second.handle.end();
  });
});
