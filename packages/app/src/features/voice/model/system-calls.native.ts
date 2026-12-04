import type { GemieSystemCallAdapter } from '@gemies/sdk';
import { NativeModule, requireNativeModule } from 'expo';
import { Asset } from 'expo-asset';
import { createRandomUuid } from '@/shared/platform/random-uuid';

type CallEvents = {
  onEndCall: (event: { id: string }) => void;
  onAudioRoute: (event: { id: string; speaker: boolean; canSwitch: boolean }) => void;
  onMuteCall: (event: { id: string; muted: boolean }) => void;
};

declare class NativeCalls extends NativeModule<CallEvents> {
  startCall(id: string, name: string): Promise<void>;
  playRingback(id: string, uri: string): Promise<void>;
  answerCall(id: string): Promise<void>;
  setMuted(id: string, muted: boolean): Promise<void>;
  setSpeaker(id: string, enabled: boolean): Promise<void>;
  endCall(id: string): Promise<void>;
}

export const systemCalls: GemieSystemCallAdapter = {
  open(name, { onEnd, onMute, onAudioRoute }) {
    const native = requireNativeModule<NativeCalls>('GemieSystemCall');
    const id = createRandomUuid();
    let ended = false;
    let answered = false;
    let ringbackRequested = false;
    const endEvent = native.addListener('onEndCall', (event) => {
      if (event.id === id) systemEnded();
    });
    const muteEvent = native.addListener('onMuteCall', (event) => {
      if (event.id === id && !ended) onMute(event.muted);
    });

    const routeEvent = native.addListener('onAudioRoute', (event) => {
      if (event.id === id && !ended) onAudioRoute?.(event.speaker, event.canSwitch);
    });

    function end() {
      if (ended) return;
      ended = true;
      endEvent.remove();
      muteEvent.remove();
      routeEvent.remove();
      void native.endCall(id).catch(() => {});
    }
    function systemEnded() {
      if (ended) return;
      end();
      onEnd();
    }
    async function start() {
      try {
        await native.startCall(id, name);
      } catch (error) {
        end();
        throw error;
      }
    }
    return {
      ready: start(),
      playRingback: async () => {
        if (answered || ended || ringbackRequested) return;
        ringbackRequested = true;
        try {
          const tone = Asset.fromModule(require('@gemies/sdk/voice/ringback.wav'));
          await tone.downloadAsync();
          if (!ended && !answered) await native.playRingback(id, tone.localUri ?? tone.uri);
        } catch {
          // Ringback is optional: resolving, downloading or playing it can fail independently of voice.
        }
      },
      answer: () => {
        if (ended || answered) return;
        answered = true;
        void native.answerCall(id).catch(systemEnded);
      },
      setSpeaker: (enabled) => {
        if (!ended) void native.setSpeaker(id, enabled).catch(() => {});
      },
      setMuted: (muted) => {
        if (!ended) void native.setMuted(id, muted).catch(systemEnded);
      },
      end,
    };
  },
};
