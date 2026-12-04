import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What every surface that offers a call gets from the launcher — the sheet, the screen and the
 * Alia app alike: the gate before a call opens, the call's end being the host's to hear, a call
 * ending when it stops being this screen's, and — the same on all three — a call always living in
 * a conversation: the open one, or one made when the call starts and shown.
 */
const toasts = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: toasts }));

import { useVoiceLauncher, type UseVoiceLauncherOptions } from '../../src/hooks/useVoiceLauncher';
import { ALIA_GEMIE_ID } from '../../src/lib/alia-gemie';
import { startGemieRingback } from '../../src/lib/gemie-ringback';
vi.mock('../../src/lib/gemie-ringback', () => ({ startGemieRingback: vi.fn(() => vi.fn()) }));

import { GemieChatLabelsProvider, DEFAULT_LABELS } from '../../src/lib/labels';
import { CALL_REQUEST_TTL_MS, useVoiceCallRequests } from '../../src/lib/voice-call-request';

function mount(
  initial: UseVoiceLauncherOptions = {},
  labels?: Parameters<typeof GemieChatLabelsProvider>[0]['labels'],
) {
  let api: ReturnType<typeof useVoiceLauncher> | null = null;
  let options = initial;
  function Probe() {
    api = useVoiceLauncher(options);
    return null;
  }
  const tree = () => (
    <GemieChatLabelsProvider labels={labels}>
      <Probe />
    </GemieChatLabelsProvider>
  );
  let renderer: TestRenderer.ReactTestRenderer | null = null;
  act(() => {
    renderer = TestRenderer.create(tree());
  });
  return {
    get api() {
      if (!api) throw new Error('did not render');
      return api;
    },
    unmount: () => act(() => renderer?.unmount()),
    set(next: UseVoiceLauncherOptions) {
      options = { ...options, ...next };
      act(() => renderer?.update(tree()));
    },
  };
}

const start = (h: ReturnType<typeof mount>) => act(async () => h.api.start());

beforeEach(() => {
  vi.mocked(startGemieRingback).mockClear();
  for (const fn of Object.values(toasts)) fn.mockReset();
  useVoiceCallRequests.getState().clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a call in the open conversation', () => {
  it('opens and hands the session everything it needs', async () => {
    const onMessagesSaved = vi.fn();
    const h = mount({ conversationId: 'c1', agentId: 'a1', apiUrl: 'https://x', onMessagesSaved });
    await start(h);

    expect(h.api.isActive).toBe(true);
    expect(h.api.sessionProps).toMatchObject({
      conversationId: 'c1',
      agentId: 'a1',
      apiUrl: 'https://x',
      onMessagesSaved,
    });
  });

  it('does not make another conversation for it', async () => {
    const resolveConversation = vi.fn(async () => 'made');
    const h = mount({ conversationId: 'c1', resolveConversation });
    await start(h);

    expect(resolveConversation).not.toHaveBeenCalled();
    expect(h.api.sessionProps.conversationId).toBe('c1');
  });

  it('tells the host when it ends, however it ended', async () => {
    const onCallEnded = vi.fn();
    const h = mount({ conversationId: 'c1', onCallEnded });
    await start(h);
    act(() => h.api.sessionProps.onEnd());

    expect(h.api.isActive).toBe(false);
    expect(onCallEnded).toHaveBeenCalledOnce();
  });
});

describe('outgoing Gemie ringback', () => {
  it('starts during the press, once, and stops immediately when the agent answers', async () => {
    const h = mount({ conversationId: 'c1', agentId: 'pepe' });
    let stop!: () => void;
    await act(async () => {
      const first = h.api.start();
      expect(startGemieRingback).toHaveBeenCalledOnce();
      stop = vi.mocked(startGemieRingback).mock.results[0]!.value;
      await h.api.start();
      await first;
    });
    expect(startGemieRingback).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    act(() => h.api.sessionProps.onAnswered?.());
    expect(stop).toHaveBeenCalledOnce();
    act(() => h.api.end());
    expect(stop).toHaveBeenCalledOnce();
    await start(h);
    expect(startGemieRingback).toHaveBeenCalledTimes(2);
    h.unmount();
  });

  it('waits for the native audio session and ignores stale activation after hangup', async () => {
    const h = mount({ conversationId: 'c1', agentId: 'pepe', deferRingbackUntilAudioActive: true });
    await start(h);
    expect(startGemieRingback).not.toHaveBeenCalled();
    act(() => h.api.sessionProps.onAudioActivated?.());
    expect(startGemieRingback).toHaveBeenCalledOnce();
    act(() => h.api.sessionProps.onAnswered?.());
    expect(vi.mocked(startGemieRingback).mock.results[0]!.value).toHaveBeenCalledOnce();
    act(() => h.api.end());
    await start(h);
    act(() => h.api.end());
    act(() => h.api.sessionProps.onAudioActivated?.());
    expect(startGemieRingback).toHaveBeenCalledOnce();
    h.unmount();
  });

  it.each([undefined, 'alia', ALIA_GEMIE_ID])(
    'keeps Alia voice mode silent (%s)',
    async (agentId) => {
      const h = mount({ conversationId: 'c1', agentId });
      await start(h);
      expect(h.api.isActive).toBe(true);
      expect(startGemieRingback).not.toHaveBeenCalled();
      h.unmount();
    },
  );

  it('never rings a blocked call', async () => {
    const h = mount({
      conversationId: 'c1',
      agentId: 'pepe',
      canStartVoice: () => 'plan-required',
    });
    await start(h);
    expect(startGemieRingback).not.toHaveBeenCalled();
    h.unmount();
  });

  it.each(['session ended', 'blur', 'unmount', 'account change', 'conversation change'])(
    'stops a still-ringing call on %s',
    async (reason) => {
      const h = mount({ conversationId: 'c1', accountId: 'u', agentId: 'pepe' });
      await start(h);
      const stop = vi.mocked(startGemieRingback).mock.results[0]!.value;
      if (reason === 'session ended') act(() => h.api.sessionProps.onEnd());
      if (reason === 'blur') h.set({ isFocused: false });
      if (reason === 'unmount') h.unmount();
      if (reason === 'account change') h.set({ accountId: 'v' });
      if (reason === 'conversation change') h.set({ conversationId: 'c2' });
      expect(stop).toHaveBeenCalledOnce();
      h.unmount();
    },
  );
});

describe('a call on a new-chat screen', () => {
  it.each(['hangup', 'leave', 'switch-account'])(
    'shows the caller immediately and discards a late thread on %s',
    async (action) => {
      let ready!: (id: string) => boolean;
      let finish!: (id: string) => void;
      const asking = mount({
        agentId: 'pepe',
        resolveConversation(beforeOpen) {
          ready = beforeOpen;
          return new Promise((resolve) => {
            finish = resolve;
          });
        },
      });
      let pending!: Promise<void>;
      act(() => {
        pending = asking.api.start();
      });
      expect(asking.api.isPreparing).toBe(true);
      expect(asking.api.sessionProps.waitingForConversation).toBe(true);
      expect(startGemieRingback).not.toHaveBeenCalled();
      act(() => {
        if (action === 'hangup') asking.api.end();
        else if (action === 'leave') asking.unmount();
        else asking.set({ accountId: 'other' });
      });
      expect(ready('late-thread')).toBe(false);
      await act(async () => {
        finish('late-thread');
        await pending;
      });
      expect(useVoiceCallRequests.getState().request).toBeNull();
    },
  );

  it('creates only one conversation for two quick presses', async () => {
    const creation = Promise.withResolvers<string>();
    const resolveConversation = vi.fn(() => creation.promise);
    const h = mount({ resolveConversation });
    await act(async () => {
      const first = h.api.start();
      const second = h.api.start();
      creation.resolve('made');
      await Promise.all([first, second]);
    });
    expect(resolveConversation).toHaveBeenCalledOnce();
  });

  it('makes the conversation after the gate, and opens once the screen shows it', async () => {
    const resolveConversation = vi.fn(async () => 'made');
    const h = mount({ resolveConversation });
    await start(h);

    // Made, asked for; not open until a screen shows that conversation.
    expect(resolveConversation).toHaveBeenCalledOnce();
    expect(h.api.isActive).toBe(false);

    h.set({ conversationId: 'made' });
    expect(h.api.isActive).toBe(true);
    expect(h.api.sessionProps.conversationId).toBe('made');
  });

  it('is taken by the launcher of the screen the host navigates to', async () => {
    const asking = mount({ resolveConversation: async () => 'made', accountId: 'u' });
    await start(asking);

    // Another screen, another launcher: the conversation the host opened.
    const destination = mount({ conversationId: 'made', accountId: 'u' });
    expect(destination.api.isActive).toBe(true);
    expect(useVoiceCallRequests.getState().request).toBeNull();
  });

  it('waits for the matching Gemie when the destination initially renders as Alia', async () => {
    const asking = mount({
      agentId: 'pepe',
      resolveConversation: async () => 'made',
      accountId: 'u',
    });
    await start(asking);
    const destination = mount({ conversationId: 'made', accountId: 'u' });
    expect(destination.api.isActive).toBe(false);
    expect(startGemieRingback).not.toHaveBeenCalled();
    destination.set({ agentId: 'pepe' });
    expect(destination.api.isActive).toBe(true);
    expect(startGemieRingback).toHaveBeenCalledOnce();
    destination.unmount();
    asking.unmount();
  });

  it('does not make a conversation for a call the gate blocks', async () => {
    const resolveConversation = vi.fn(async () => 'made');
    const h = mount({ resolveConversation, canStartVoice: () => 'sign-in' });
    await start(h);

    expect(resolveConversation).not.toHaveBeenCalled();
    expect(useVoiceCallRequests.getState().request).toBeNull();
  });

  it('does not open a call whose conversation could not be made', async () => {
    const h = mount({ resolveConversation: async () => undefined });
    await start(h);
    h.set({ conversationId: 'anything' });

    expect(h.api.isActive).toBe(false);
  });

  it.each([
    ['another account', { conversationId: 'made', accountId: 'v' }],
    ['another conversation', { conversationId: 'other', accountId: 'u' }],
  ])('is not opened for %s', async (_, shown) => {
    const asking = mount({ resolveConversation: async () => 'made', accountId: 'u' });
    await start(asking);

    expect(mount(shown).api.isActive).toBe(false);
  });

  it('is not opened by a screen that arrives after the request went stale', async () => {
    vi.useFakeTimers();
    const asking = mount({ resolveConversation: async () => 'made', accountId: 'u' });
    await start(asking);
    vi.advanceTimersByTime(CALL_REQUEST_TTL_MS + 1);

    expect(mount({ conversationId: 'made', accountId: 'u' }).api.isActive).toBe(false);
  });
});

describe('the gate', () => {
  it('does not open a call the host blocks, and says why', async () => {
    const onVoiceBlocked = vi.fn();
    const h = mount({ conversationId: 'c1', canStartVoice: () => 'plan-required', onVoiceBlocked });
    await start(h);

    expect(h.api.isActive).toBe(false);
    expect(toasts.info).toHaveBeenCalledWith(DEFAULT_LABELS.voiceBlocked('plan-required'));
    expect(onVoiceBlocked).toHaveBeenCalledWith('plan-required');
  });

  it('says out of credits as an error, in the host language', async () => {
    const h = mount(
      { conversationId: 'c1', canStartVoice: () => 'credits-exhausted' },
      { voiceBlocked: (r) => `t:${r}` },
    );
    await start(h);

    expect(toasts.error).toHaveBeenCalledWith('t:credits-exhausted');
  });

  it('sends its notices to the host when it has a home for them', async () => {
    const onNotice = vi.fn();
    const h = mount({ conversationId: 'c1', canStartVoice: () => 'sign-in', onNotice });
    await start(h);

    expect(onNotice).toHaveBeenCalledWith({
      kind: 'info',
      text: DEFAULT_LABELS.voiceBlocked('sign-in'),
    });
    expect(toasts.info).not.toHaveBeenCalled();
  });

  it('does not start a call from a screen that is not on show', async () => {
    const h = mount({ conversationId: 'c1', isFocused: false });
    await start(h);

    expect(h.api.isActive).toBe(false);
  });
});

describe('a live call', () => {
  it('ends when another route covers its screen', async () => {
    const h = mount({ conversationId: 'c1' });
    await start(h);
    h.set({ isFocused: false });

    expect(h.api.isActive).toBe(false);
  });

  it('ends when the screen moves to another conversation', async () => {
    const h = mount({ conversationId: 'c1' });
    await start(h);
    h.set({ conversationId: 'c2' });

    expect(h.api.isActive).toBe(false);
  });

  it('ends when the account changes', async () => {
    const h = mount({ conversationId: 'c1', accountId: 'u' });
    await start(h);
    h.set({ accountId: 'v' });

    expect(h.api.isActive).toBe(false);
  });

  it('is kept while its screen, conversation and account are unchanged', async () => {
    const h = mount({ conversationId: 'c1', accountId: 'u' });
    await start(h);
    h.set({ isFocused: true });

    expect(h.api.isActive).toBe(true);
  });
});
