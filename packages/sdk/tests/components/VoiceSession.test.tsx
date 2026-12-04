import { StrictMode } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import type { GemieSystemCallAdapter, VoiceSessionProps } from '../../src/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const room = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  connect: vi.fn(),
  setMuted: vi.fn(),
  options: {} as { onAnswered?: () => void },
}));

vi.mock('../../src/hooks/useVoiceRoom', () => ({
  useVoiceRoom: (options: typeof room.options) => {
    room.options = options;
    return {
      room: null,
      roomState: 'disconnected',
      agentState: 'idle',
      isMuted: false,
      errorCode: null,
      endedReason: null,
      endingSoonMs: null,
      callState: { kind: 'idle' },
      messages: [],
      isConnected: false,
      connect: room.connect,
      toggleMute: vi.fn(),
      setMuted: room.setMuted,
      ...room.state,
    };
  },
}));
vi.mock('../../src/hooks/useAudioLevelMonitor', () => ({
  useAudioLevelMonitor: () => ({ captureLevel: { value: 0 }, playbackLevel: { value: 0 } }),
}));
vi.mock('../../src/hooks/useAudioLevels', () => ({
  useAudioLevels: () => ({ waveAmplitude: { value: 0 } }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../src/components/voice/GemieCallScreen', () => ({ GemieCallScreen: () => null }));
vi.mock('../../src/components/voice/VoiceControls', () => ({ VoiceControls: () => null }));

import { GemieCallScreen } from '../../src/components/voice/GemieCallScreen';
import { VoiceSession } from '../../src/components/voice/VoiceSession';
import { VOICE_ERROR_MESSAGES } from '../../src/lib/speech-messages';
import { GemieChatLabelsProvider, DEFAULT_LABELS } from '../../src/lib/labels';

function mount(state: Record<string, unknown>) {
  room.state = state;
  const onEnd = vi.fn();
  const onNotice = vi.fn();
  const onStateChange = vi.fn();
  act(() => {
    TestRenderer.create(
      <VoiceSession onStateChange={onStateChange} onEnd={onEnd} onNotice={onNotice} />,
    );
  });
  return { onEnd, onNotice, onStateChange };
}

describe('VoiceSession', () => {
  beforeEach(() => {
    room.state = {};
    room.connect.mockClear();
  });

  it('keeps the microphone and transport idle until the new conversation is ready', () => {
    const props = { onStateChange: vi.fn(), onEnd: vi.fn() };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(<VoiceSession {...props} waitingForConversation />);
    });
    expect(room.connect).not.toHaveBeenCalled();
    act(() => renderer.update(<VoiceSession {...props} conversationId="created" />));
    expect(room.connect).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it('dials once it is mounted', () => {
    mount({});

    expect(room.connect).toHaveBeenCalledOnce();
  });

  it.each([
    ['primary', 'assistant'],
    ['user', 'user'],
    [null, null],
  ] as const)(
    'reports the live room speaker %s independently of the transcript',
    (currentSpeaker, speaker) => {
      const { onStateChange } = mount({ currentSpeaker, messages: [] });
      expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ speaker }));
    },
  );

  it.each(['plan-required', 'credits-exhausted', 'mic-denied', 'connection-lost'] as const)(
    'ends a call that failed (%s) and says why, once',
    (code) => {
      const { onEnd, onNotice } = mount({ roomState: 'error', errorCode: code });

      expect(onNotice).toHaveBeenCalledOnce();
      expect(onNotice).toHaveBeenCalledWith({ kind: 'error', text: VOICE_ERROR_MESSAGES[code] });
      expect(onEnd).toHaveBeenCalledOnce();
    },
  );

  it('still says something when the room failed without a code', () => {
    const { onEnd, onNotice } = mount({ roomState: 'error' });

    expect(onNotice).toHaveBeenCalledWith({
      kind: 'error',
      text: VOICE_ERROR_MESSAGES['realtime-failed'],
    });
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('does not end a call that has not been placed yet', () => {
    const { onEnd, onNotice } = mount({ roomState: 'disconnected' });

    expect(onEnd).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it('uses the host labels for what it says', () => {
    const onNotice = vi.fn();
    room.state = { roomState: 'error', errorCode: 'mic-denied' };
    act(() => {
      TestRenderer.create(
        <GemieChatLabelsProvider labels={{ voiceError: (code) => `t:${code}` }}>
          <VoiceSession onStateChange={vi.fn()} onEnd={vi.fn()} onNotice={onNotice} />
        </GemieChatLabelsProvider>,
      );
    });

    expect(onNotice).toHaveBeenCalledWith({ kind: 'error', text: 't:mic-denied' });
  });

  describe('a call that was reached', () => {
    function reach(next: Record<string, unknown>) {
      const onEnd = vi.fn();
      const onNotice = vi.fn();
      const tree = () => <VoiceSession onStateChange={vi.fn()} onEnd={onEnd} onNotice={onNotice} />;
      let renderer: TestRenderer.ReactTestRenderer | null = null;
      room.state = { roomState: 'connected' };
      act(() => {
        renderer = TestRenderer.create(tree());
      });
      room.state = next;
      act(() => renderer?.update(tree()));
      return { onEnd, onNotice };
    }

    it('ends without a word when the person hung up', () => {
      const { onEnd, onNotice } = reach({ roomState: 'disconnected', endedReason: 'hangup' });

      expect(onEnd).toHaveBeenCalledOnce();
      expect(onNotice).not.toHaveBeenCalled();
    });

    it('says a call moved to another device as information, never as an error', () => {
      const { onEnd, onNotice } = reach({
        roomState: 'disconnected',
        endedReason: 'call-moved-elsewhere',
      });

      expect(onNotice).toHaveBeenCalledOnce();
      expect(onNotice).toHaveBeenCalledWith({
        kind: 'info',
        text: DEFAULT_LABELS.voiceEnded('call-moved-elsewhere'),
      });
      expect(onEnd).toHaveBeenCalledOnce();
    });

    it('ends when the room went away, without a notice', () => {
      const { onEnd, onNotice } = reach({ roomState: 'disconnected' });

      expect(onEnd).toHaveBeenCalledOnce();
      expect(onNotice).not.toHaveBeenCalled();
    });
  });

  it('warns once that the call is about to reach its limit', () => {
    const onNotice = vi.fn();
    const tree = () => <VoiceSession onStateChange={vi.fn()} onEnd={vi.fn()} onNotice={onNotice} />;
    room.state = { roomState: 'connected', endingSoonMs: 60_000 };
    let renderer: TestRenderer.ReactTestRenderer | null = null;
    act(() => {
      renderer = TestRenderer.create(tree());
    });
    act(() => renderer?.update(tree()));

    expect(onNotice).toHaveBeenCalledOnce();
    expect(onNotice).toHaveBeenCalledWith({
      kind: 'warning',
      text: DEFAULT_LABELS.voiceEndingSoon,
    });
  });
});

describe('native outgoing Gemie calls', () => {
  function prepare() {
    const handle = {
      ready: Promise.withResolvers<void>(),
      answer: vi.fn(),
      setMuted: vi.fn(),
      setSpeaker: vi.fn(),
      end: vi.fn(),
    };
    const open = vi.fn<GemieSystemCallAdapter['open']>(() => ({
      ...handle,
      ready: handle.ready.promise,
    }));
    const onEnd = vi.fn();
    const onNotice = vi.fn();
    const onAnswered = vi.fn();
    const onAudioActivated = vi.fn();
    const participant = { id: 'pepe', name: 'Pepe', character: {} as never };
    const props: VoiceSessionProps = {
      agentId: 'pepe',
      participant,
      systemCalls: { open },
      onEnd,
      onAnswered,
      onAudioActivated,
      onStateChange: vi.fn(),
      onNotice,
    };
    return { handle, open, props, onEnd, onNotice, onAnswered, onAudioActivated };
  }

  beforeEach(() => {
    room.state = {};
    room.connect.mockClear();
    room.setMuted.mockClear();
  });

  it('displays the route confirmed by the OS and keeps playback and microphone mute independent', async () => {
    const { open, props, handle } = prepare();
    const toggleOutputMuted = vi.fn();
    room.state = { toggleOutputMuted };
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} />);
    });
    const controls = () => renderer.root.findByType(GemieCallScreen).props.speakerRoute!;
    expect(controls()).toMatchObject({ speaker: false, canSwitch: false });
    const actions = open.mock.calls[0]![1];
    act(() => actions.onAudioRoute?.(false, true));
    act(() => controls().setSpeaker(true));
    expect(handle.setSpeaker).toHaveBeenCalledExactlyOnceWith(true);
    expect(controls().speaker).toBe(false);
    act(() => actions.onAudioRoute?.(true, true));
    expect(controls().speaker).toBe(true);
    expect(toggleOutputMuted).not.toHaveBeenCalled();
    expect(room.setMuted).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it('opens just one OS call when React replays effects at mount', async () => {
    const { handle, open, props } = prepare();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <StrictMode>
          <VoiceSession {...props} />
        </StrictMode>,
      );
    });
    expect(open).toHaveBeenCalledOnce();
    await act(async () => {
      handle.ready.resolve();
    });
    expect(room.connect).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
    expect(handle.end).toHaveBeenCalledOnce();
  });

  it('keeps Alia on her inline voice session even if a host supplies a system-call adapter', async () => {
    const { open, props } = prepare();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} agentId="alia" />);
    });
    expect(open).not.toHaveBeenCalled();
    expect(room.connect).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it('waits for OS audio, synchronizes mute and reports the real pickup before closing the OS call', async () => {
    const { handle, open, props, onAudioActivated, onAnswered, onEnd } = prepare();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} />);
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toBe('Pepe');
    expect(room.connect).not.toHaveBeenCalled();
    const actions = open.mock.calls[0]![1];
    act(() => actions.onMute(true));
    expect(room.setMuted).toHaveBeenCalledWith(true);
    expect(handle.setMuted).not.toHaveBeenCalled();
    await act(async () => {
      handle.ready.resolve();
    });
    expect(onAudioActivated).toHaveBeenCalledOnce();
    expect(room.connect).toHaveBeenCalledOnce();
    expect(room.setMuted).toHaveBeenLastCalledWith(true);
    act(() => room.options.onAnswered?.());
    expect(onAnswered).toHaveBeenCalledOnce();
    expect(handle.answer).toHaveBeenCalledOnce();
    room.state = { isMuted: true };
    act(() => renderer.update(<VoiceSession {...props} />));
    expect(handle.setMuted).not.toHaveBeenCalled();
    room.state = { isMuted: false };
    act(() => renderer.update(<VoiceSession {...props} />));
    expect(handle.setMuted).toHaveBeenCalledWith(false);
    act(() => actions.onEnd());
    expect(onEnd).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
    expect(handle.end).toHaveBeenCalledOnce();
    act(() => actions.onEnd());
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('uses the native ringback when the system owns the audio route', async () => {
    const { open, props, handle, onAudioActivated } = prepare();
    const playRingback = vi.fn();
    open.mockReturnValue({ ...handle, ready: handle.ready.promise, playRingback });
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} />);
    });
    expect(playRingback).not.toHaveBeenCalled();
    await act(async () => {
      handle.ready.resolve();
    });
    expect(playRingback).toHaveBeenCalledOnce();
    expect(onAudioActivated).not.toHaveBeenCalled();
    act(() => room.options.onAnswered?.());
    expect(handle.answer).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
    expect(handle.end).toHaveBeenCalledOnce();
  });

  it('reports a failure to open the system call without opening the microphone', async () => {
    const { handle, props, onNotice, onEnd, onAudioActivated } = prepare();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} />);
    });
    await act(async () => {
      handle.ready.reject(new Error('OS rejected outgoing call'));
    });
    expect(room.connect).not.toHaveBeenCalled();
    expect(onAudioActivated).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(onNotice).toHaveBeenCalledWith({
      kind: 'error',
      text: VOICE_ERROR_MESSAGES['voice-unavailable'],
    });
    act(() => renderer.unmount());
    expect(handle.end).toHaveBeenCalledOnce();
  });

  it('cleans up immediately when cancelled while waiting for OS audio and ignores a late activation', async () => {
    const { handle, open, props, onEnd, onAudioActivated } = prepare();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<VoiceSession {...props} />);
    });
    act(() => renderer.unmount());
    expect(handle.end).toHaveBeenCalledOnce();
    await act(async () => {
      handle.ready.resolve();
    });
    expect(onAudioActivated).not.toHaveBeenCalled();
    expect(room.connect).not.toHaveBeenCalled();
    act(() => open.mock.calls[0]![1].onEnd());
    expect(onEnd).not.toHaveBeenCalled();
  });
});
