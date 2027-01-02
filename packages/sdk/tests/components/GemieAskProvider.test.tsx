import { createRef, forwardRef, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * One sheet an app mounts once and opens on any agent: signed out, `ask` is Oxy's sign-in; signed
 * in, it opens the sheet on the agent asked for, with the app's configuration, and the turn.
 *
 * Three times: the root entry's provider imports its sheet statically, the ask entry's and the
 * text-only ask entry's load it lazily; all answer the same `useAskGemie`.
 */

const world = vi.hoisted(() => ({
  canUsePrivateApi: false,
  pending: false,
  account: 'reader',
  currentLanguage: 'en',
  signIn: vi.fn(async () => ({ status: 'dialog-opened' as const })),
  sheets: [] as Array<Record<string, unknown>>,
  presented: [] as Array<{ agent: unknown; turn: unknown }>,
  resumed: [] as Array<{ agent: unknown; conversationId: string }>,
  dismissed: 0,
}));

vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ currentLanguage: world.currentLanguage }),
  useAuth: () => ({
    canUsePrivateApi: world.canUsePrivateApi,
    user: world.canUsePrivateApi ? { id: world.account } : undefined,
    isPrivateApiPending: world.pending,
    signIn: world.signIn,
  }),
}));
// The default sheet's Bloom chart cards; the sheet itself is stubbed below.
vi.mock('../../src/components/charts/default-chart-cards', () => ({}));
vi.mock('@oxy.so/bloom/suggestion-stack', () => ({ SuggestionStack: () => null }));
vi.mock('../../src/components/GemieChatSheet', () => ({
  GemieChatSheet: forwardRef(function Sheet(props: Record<string, unknown>, ref) {
    world.sheets.push(props);
    useImperativeHandle(ref, () => ({
      present: (turn?: unknown) => world.presented.push({ agent: props.agent, turn }),
      resume: (conversationId: string) =>
        world.resumed.push({ agent: props.agent, conversationId }),
      dismiss: () => {
        world.dismissed += 1;
        if (typeof props.onDismiss === 'function') props.onDismiss();
      },
    }));
    return null;
  }),
}));

import {
  type GemieAsk,
  GemieAskProvider as RootAskProvider,
  useAskGemie,
} from '../../src/components/GemieAskProvider';
import { GemieAskProvider as LazyAskProvider } from '../../src/components/GemieAskProviderLazy';
import { GemieAskProvider as TextAskProvider } from '../../src/components/GemieAskProviderText';
import { GemieAskProvider as LeanAskProvider, useAskGemie as useLeanAsk } from '../../src/ask-lean';
import { useComposerDraftStore } from '../../src/runtime/composer-draft-store';
import { useGemieActivityStore } from '../../src/lib/activity-store';
import { createLazyAskProvider } from '../../src/components/createLazyAskProvider';
import { GemieAskSheet } from '../../src/components/GemieAskSheetBase';
import {
  GemieAskProvider as EagerEntryProvider,
  useAskGemie as useEagerAskAgent,
} from '../../src/ask-eager';

it('exports the root provider and hook from the eager entry', () => {
  expect(EagerEntryProvider).toBe(RootAskProvider);
  expect(useEagerAskAgent).toBe(useAskGemie);
  expect(useLeanAsk).toBe(useAskGemie);
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** Runs `step` and lets the lazily loaded sheet arrive and present what it was handed. */
async function settle(step: () => void = () => undefined) {
  await act(async () => {
    step();
    await import('../../src/components/GemieAskSheet');
    await import('../../src/components/GemieAskSheetLean');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

let ask: GemieAsk;
function Button() {
  ask = useAskGemie();
  return null;
}

describe.each([
  ['root entry (static sheet)', RootAskProvider],
  ['ask/eager entry (static sheet)', EagerEntryProvider],
  ['ask entry (lazy sheet)', LazyAskProvider],
  ['ask/text entry (lazy sheet, no call)', TextAskProvider],
  ['ask/lean entry (lazy sheet, the host’s chart cards)', LeanAskProvider],
])('GemieAskProvider of the %s', (_entry, GemieAskProvider) => {
  const hostTools = {
    definitions: [],
    execute: async () => ({ outcome: 'applied' as const }),
  };
  const onFeatureLocked = vi.fn();
  let renderer: ReactTestRenderer | null = null;
  const providerRef = createRef<GemieAsk>();
  async function mount() {
    await act(async () => {
      renderer = create(
        <GemieAskProvider
          ref={providerRef}
          agents={{ alia: {}, sindi: { id: 'agent-sindi' } }}
          app="homiio"
          hostTools={hostTools}
          clientContext="Homiio — viewing listing 7"
          onFeatureLocked={onFeatureLocked}
          welcomeSuggestions={[{ id: 's', text: 'Find a flat' }]}
          welcomeCards={[
            {
              id: 'plan',
              icon: '💡',
              title: 'Plan',
              body: 'Details',
              actionLabel: 'Use',
              prompt: 'My plan',
            },
          ]}
        >
          <Button />
        </GemieAskProvider>,
      );
    });
  }

  beforeEach(() => {
    world.canUsePrivateApi = false;
    world.pending = false;
    world.account = 'reader';
    useComposerDraftStore.setState({ account: null, drafts: {} });
    useGemieActivityStore.setState({ local: {} });
    world.currentLanguage = 'en';
    world.signIn.mockClear();
    world.sheets = [];
    world.presented = [];
    world.resumed = [];
    world.dismissed = 0;
  });
  afterEach(async () => {
    if (renderer !== null) await act(async () => renderer?.unmount());
    renderer = null;
  });

  describe('the provider', () => {
    it('offers an editable suggestion once, without starting or resuming a conversation', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle();
      expect(ask.canSuggestDraft).toBe(true);
      expect(world.sheets).toEqual([]);
      await settle(() => {
        ask.askDraft('What should I do next?');
        ask.askDraft('Accidental second press');
      });

      expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
      expect(world.resumed).toEqual([]);
      const store = useComposerDraftStore.getState();
      expect(store.drafts['']?.text).toBe('What should I do next?');
      expect(ask.canSuggestDraft).toBe(false);
      await settle(() => store.setText(store.address(null), 'My changes'));
      await settle(() => ask.dismiss());
      expect(ask.canSuggestDraft).toBe(false);
      await settle(() => providerRef.current?.askDraft('Leave my changes alone'));
      expect(useComposerDraftStore.getState().drafts['']?.text).toBe('My changes');
      await settle(() => store.clear(store.address(null)));
      expect(ask.canSuggestDraft).toBe(false);
      await settle(() => ask.dismiss());
      expect(ask.canSuggestDraft).toBe(true);
    });

    it('keeps a late edit and does not offer suggestions over an active turn or another agent', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle();
      const store = useComposerDraftStore.getState();
      await settle(() => {
        ask.askDraft('The offer');
        store.setText(store.address(null), 'Just typed');
      });
      expect(useComposerDraftStore.getState().drafts['']?.text).toBe('Just typed');
      await settle(() => ask.dismiss());
      const activity = useGemieActivityStore.getState();
      await settle(() => {
        store.clear(store.address(null));
        activity.setLocal('other', 'thinking');
      });
      expect(ask.canSuggestDraft).toBe(false);
      await settle(() => ask.askDraft('While busy'));
      expect(useComposerDraftStore.getState().drafts).toEqual({});
      await settle(() => {
        activity.setLocal('other', 'idle');
        ask.resume('sindi', 'existing');
      });
      expect(ask.canSuggestDraft).toBe(false);
      const previous = world.presented.length;
      await settle(() => ask.askDraft('Replace the open sheet'));
      expect(world.presented).toHaveLength(previous);
      expect(world.sheets.at(-1)?.agent).toEqual({ id: 'agent-sindi' });
      expect(useComposerDraftStore.getState().drafts).toEqual({});
    });

    it('waits for a resolved session and never replays a visitor’s press after sign-in', async () => {
      world.pending = true;
      await mount();
      expect(ask.canSuggestDraft).toBe(false);
      await settle(() => ask.askDraft('During restore'));
      expect(world.signIn).not.toHaveBeenCalled();
      const refresh = () =>
        renderer?.update(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        );
      world.pending = false;
      await settle(refresh);
      expect(ask.canSuggestDraft).toBe(true);
      await settle(() => ask.askDraft('Guest suggestion'));
      expect(world.signIn).toHaveBeenCalledTimes(1);
      world.canUsePrivateApi = true;
      await settle(refresh);
      expect(world.presented).toEqual([]);
      expect(useComposerDraftStore.getState().drafts).toEqual({});
    });

    it('cancels a pending opening when the reader changes', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => {
        ask.askDraft('Only for the first reader');
        world.account = 'other';
        renderer?.update(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        );
      });
      expect(world.presented).toEqual([]);
      expect(useComposerDraftStore.getState()).toMatchObject({ account: 'other', drafts: {} });
      await settle(() => ask.ask());
      expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
      expect(useComposerDraftStore.getState().drafts).toEqual({});
    });

    it('signed out, mounts no sheet and asks Oxy to sign the person in', async () => {
      await mount();
      await settle(() => ask.ask('sindi'));

      expect(world.signIn).toHaveBeenCalledTimes(1);
      expect(world.sheets).toEqual([]);
      expect(world.presented).toEqual([]);
    });

    it('signed in, opens the one sheet on the agent asked for, with the turn and the app’s setup', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => ask.ask('sindi', { text: 'Is this flat a good price?' }));

      expect(world.signIn).not.toHaveBeenCalled();
      expect(world.presented).toEqual([
        { agent: { id: 'agent-sindi' }, turn: { text: 'Is this flat a good price?' } },
      ]);
      const sheet = world.sheets.at(-1);
      expect(sheet).toMatchObject({
        agent: { id: 'agent-sindi' },
        app: 'homiio',
        hostTools,
        clientContext: 'Homiio — viewing listing 7',
        onFeatureLocked,
      });
      // An agent greets with its own starters, not the app's suggestions for Alia.
      expect(sheet?.welcomeSuggestions).toBeUndefined();
      expect(sheet?.renderWelcomeCards).toBeUndefined();
    });

    it('opens on Alia for an entry without an id, or no key at all', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => ask.ask('alia'));
      await settle(() => ask.ask());

      expect(world.presented.map((p) => p.agent)).toEqual([undefined, undefined]);
      expect(world.sheets.at(-1)?.welcomeSuggestions).toEqual([{ id: 's', text: 'Find a flat' }]);
      expect(world.sheets.at(-1)?.renderWelcomeCards).toEqual(expect.any(Function));
    });

    it('signed in, mounts nothing until the first ask, so the chat arrives with it', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle();
      expect(world.sheets).toEqual([]);

      await settle(() => ask.ask());
      expect(world.sheets.length).toBeGreaterThan(0);
      expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
    });

    it('refuses a key it was not given', async () => {
      world.canUsePrivateApi = true;
      await mount();
      expect(() => ask.ask('nobody')).toThrow(/no agent "nobody"/);
    });

    it('picks a stored conversation up again in the sheet of its agent', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => ask.resume('sindi', 'conv-7'));

      expect(world.resumed).toEqual([{ agent: { id: 'agent-sindi' }, conversationId: 'conv-7' }]);
      expect(world.presented).toEqual([]);
    });

    it('closes the sheet, through the hook and through the ref the code above it holds', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => ask.ask('sindi'));
      await settle(() => ask.dismiss());
      await settle(() => providerRef.current?.dismiss());

      expect(world.dismissed).toBe(2);
    });
  });

  it('opens in Oxy’s resolved language and updates the mounted sheet on an account language change', async () => {
    world.canUsePrivateApi = true;
    world.currentLanguage = 'es-ES';
    function Host() {
      return (
        <GemieAskProvider app="mention">
          <Button />
        </GemieAskProvider>
      );
    }
    await act(async () => {
      renderer = create(<Host />);
    });
    await settle(() => ask.ask());
    expect(world.sheets.at(-1)?.labels).toMatchObject({ locale: 'es-ES' });
    world.currentLanguage = 'en-GB';
    await settle(() => renderer?.update(<Host />));
    expect(world.sheets.at(-1)?.labels).toMatchObject({ locale: 'en-GB' });
    expect(world.presented).toHaveLength(1);
  });

  it('keeps an explicit host language and custom labels', async () => {
    world.canUsePrivateApi = true;
    world.currentLanguage = 'es';
    await act(async () => {
      renderer = create(
        <GemieAskProvider labels={{ locale: 'en', clear: 'Reset' }}>
          <Button />
        </GemieAskProvider>,
      );
    });
    await settle(() => ask.ask());
    expect(world.sheets.at(-1)?.labels).toMatchObject({ locale: 'en', clear: 'Reset' });
  });
});

describe('loading an Ask sheet on demand', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    world.canUsePrivateApi = true;
    world.account = 'reader';
    world.pending = false;
    world.sheets = [];
    world.presented = [];
    world.resumed = [];
    useComposerDraftStore.setState({ account: world.account, drafts: {} });
    useGemieActivityStore.setState({ local: {} });
  });
  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    useComposerDraftStore.setState({ account: null, drafts: {} });
  });

  function mount(load: () => Promise<{ GemieAskSheet: typeof GemieAskSheet }>, preload = false) {
    const Provider = createLazyAskProvider(load);
    const tree = () => (
      <Provider preload={preload} agents={{ sindi: { id: 'agent-sindi' } }}>
        <Button />
      </Provider>
    );
    act(() => {
      renderer = create(tree());
    });
    return () => renderer?.update(tree());
  }

  it('keeps the module cold and still protects a draft found at first open', async () => {
    const store = useComposerDraftStore.getState();
    store.setText(store.address(null), 'Already here');
    const load = vi.fn(async () => ({ GemieAskSheet }));
    mount(load);
    expect(load).not.toHaveBeenCalled();
    expect(world.sheets).toEqual([]);
    expect(ask.canSuggestDraft).toBe(true);
    await settle(() => ask.askDraft('Replace nothing'));
    expect(load).toHaveBeenCalledTimes(1);
    expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
    expect(useComposerDraftStore.getState().drafts['']?.text).toBe('Already here');
    await settle(() => ask.dismiss());
    expect(ask.canSuggestDraft).toBe(false);
  });

  it('shares a warm fetch with a press and opens the latest agent as soon as it resolves', async () => {
    const sheet = Promise.withResolvers<{ GemieAskSheet: typeof GemieAskSheet }>();
    const load = vi.fn(() => sheet.promise);
    mount(load, true);
    expect(load).toHaveBeenCalledTimes(1);
    act(() => ask.ask());
    act(() => ask.resume('sindi', 'saved'));
    expect(world.sheets).toEqual([]);
    await act(async () => sheet.resolve({ GemieAskSheet }));
    expect(load).toHaveBeenCalledTimes(1);
    expect(world.resumed).toEqual([{ agent: { id: 'agent-sindi' }, conversationId: 'saved' }]);
    expect(world.presented).toEqual([]);
    // A warm sheet can open synchronously on a different agent, with no new lazy boundary.
    act(() => ask.ask());
    expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each(['dismiss', 'switch reader'])(
    'drops an opening during a slow import on %s',
    async (action) => {
      const sheet = Promise.withResolvers<{ GemieAskSheet: typeof GemieAskSheet }>();
      const load = vi.fn(() => sheet.promise);
      const refresh = mount(load);
      act(() => ask.askDraft('Private suggestion'));
      expect(load).toHaveBeenCalledTimes(1);
      act(() => {
        if (action === 'dismiss') ask.dismiss();
        else {
          world.account = 'other';
          refresh();
        }
      });
      await act(async () => sheet.resolve({ GemieAskSheet }));
      expect(world.sheets).toEqual([]);
      expect(useComposerDraftStore.getState().drafts).toEqual({});
      act(() => ask.ask());
      expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
      expect(useComposerDraftStore.getState().drafts).toEqual({});
      expect(load).toHaveBeenCalledTimes(1);
    },
  );

  it('retries a failed speculative load on demand', async () => {
    const load = vi.fn(async () => ({ GemieAskSheet })).mockRejectedValueOnce(new Error('offline'));
    mount(load, true);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    await settle(() => ask.ask());
    expect(load).toHaveBeenCalledTimes(2);
    expect(world.presented).toEqual([{ agent: undefined, turn: undefined }]);
  });

  it('propagates an actual opening failure through React', async () => {
    const failure = new Error('Could not load the sheet');
    mount(() => Promise.reject(failure));
    await expect(settle(() => ask.ask())).rejects.toBe(failure);
    expect(world.sheets).toEqual([]);
  });
});

describe('GemieAskProvider of the ask/lean entry', () => {
  it('hands the sheet the host’s chart cards', async () => {
    world.canUsePrivateApi = true;
    world.sheets = [];
    const chartCards = { LineChartCard: () => null, BarListCard: () => null } as never;
    let renderer: ReactTestRenderer | null = null;
    await act(async () => {
      renderer = create(
        <LeanAskProvider chartCards={chartCards}>
          <Button />
        </LeanAskProvider>,
      );
    });
    await settle(() => ask.ask());

    expect(world.sheets.at(-1)?.chartCards).toBe(chartCards);
    await act(async () => renderer?.unmount());
  });
});
