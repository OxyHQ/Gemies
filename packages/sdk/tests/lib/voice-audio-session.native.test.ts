import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoiceAudioEngine } from '../../src/lib/voice-audio-engine.native';

const device = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  createContext: vi.fn(),
  setActive: vi.fn(async (_active: boolean) => {}),
  startRecorder: vi.fn(async () => ({ status: 'success' })),
  stopRecorder: vi.fn(async () => {}),
}));

vi.mock('react-native', () => ({ Platform: device.platform }));
vi.mock('react-native-audio-api', () => ({
  AudioManager: {
    setAudioSessionOptions: () => {},
    requestRecordingPermissions: async () => 'Granted',
    setAudioSessionActivity: device.setActive,
  },
  AudioContext: class {
    constructor(options: unknown) {
      device.createContext(options);
    }
    createGain() {
      return { gain: { value: 0 }, connect() {}, disconnect() {} };
    }
    async close() {}
  },
  AudioRecorder: class {
    onAudioReady() {
      return { status: 'success' };
    }
    clearOnAudioReady() {}
    start = device.startRecorder;
    stop = device.stopRecorder;
  },
}));

describe('native voice audio session ownership', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    { os: 'ios', managed: true, changes: [] },
    { os: 'ios', managed: false, changes: [true, false] },
    { os: 'android', managed: true, changes: [true, false] },
    { os: 'android', managed: false, changes: [true, false] },
  ])(
    'manages the recorder on $os with systemAudioManaged=$managed',
    async ({ os, managed, changes }) => {
      device.platform.OS = os;
      const engine = createVoiceAudioEngine({ systemAudioManaged: managed });
      await engine.start({
        onCaptureFrame: vi.fn(),
        onCaptureLevel: vi.fn(),
        onPlaybackStarted: vi.fn(),
        onPlaybackLevel: vi.fn(),
        onPlaybackIdle: vi.fn(),
        onError: vi.fn(),
      });
      engine.stop();
      expect(device.createContext).toHaveBeenCalledWith({
        sampleRate: 24_000,
        ...(os === 'android' && managed ? { androidUsage: 'voiceCommunication' } : {}),
      });
      expect(device.startRecorder).toHaveBeenCalledTimes(1);
      expect(device.stopRecorder).toHaveBeenCalledTimes(1);
      expect(device.setActive.mock.calls.flat()).toEqual(changes);
    },
  );
});
