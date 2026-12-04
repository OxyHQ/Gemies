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
  accountId: undefined as string | undefined,
  currentLanguage: 'en',
  signIn: vi.fn(async () => ({ status: 'dialog-opened' as const })),
  sheets: [] as Array<Record<string, unknown>>,
  presented: [] as Array<{ agent: unknown; turn: unknown; origin?: unknown; draft?: string }>,
  resumed: [] as Array<{ agent: unknown; conversationId: string }>,
  dismissed: 0,
}));

vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({
    currentLanguage: world.currentLanguage,
    user: world.accountId ? { id: world.accountId } : undefined,
  }),
  useAuth: () => ({ canUsePrivateApi: world.canUsePrivateApi, signIn: world.signIn }),
}));
// Exercise the button-to-sheet contract with the real provider. Only the native drawing is replaced.
vi.mock('../../src/components/AliaLight', () => ({ AliaLightTrigger: 'button' }));
// The default sheet's Bloom chart cards; the sheet itself is stubbed below.
vi.mock('../../src/components/charts/default-chart-cards', () => ({}));
vi.mock('../../src/components/GemieChatSheet', () => ({
  GemieChatSheet: forwardRef(function Sheet(props: Record<string, unknown>, ref) {
    world.sheets.push(props);
    useImperativeHandle(ref, () => ({
      present: (turn?: unknown, origin?: unknown, draft?: string) =>
        world.presented.push({ agent: props.agent, turn, origin, draft }),
      resume: (conversationId: string) =>
        world.resumed.push({ agent: props.agent, conversationId }),
      dismiss: () => {
        world.dismissed += 1;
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
import { AliaAskButton } from '../../src/components/AliaAskButton';
import { GemieAskProvider as LazyAskProvider } from '../../src/components/GemieAskProviderLazy';
import { GemieAskProvider as TextAskProvider } from '../../src/components/GemieAskProviderText';
import { GemieAskProvider as LeanAskProvider } from '../../src/components/GemieAskProviderLean';
import {
  GemieAskProvider as EagerEntryProvider,
  useAskGemie as useEagerAskAgent,
} from '../../src/ask-eager';

it('exports the root provider and hook from the eager entry', () => {
  expect(EagerEntryProvider).toBe(RootAskProvider);
  expect(useEagerAskAgent).toBe(useAskGemie);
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
  const renderWelcomeScreen = vi.fn(() => null);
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
          renderWelcomeScreen={renderWelcomeScreen}
          welcomeSuggestions={[{ id: 's', text: 'Find a flat' }]}
        >
          <Button />
        </GemieAskProvider>,
      );
    });
  }

  beforeEach(() => {
    world.canUsePrivateApi = false;
    world.accountId = undefined;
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
    it('keeps welcome card labels in the sheet and uses complete sentences on the launcher', async () => {
      world.currentLanguage = 'es';
      await mount();
      expect(ask.contextPrompts).toEqual([
        { text: 'Ayúdame a desarrollar una idea.', draft: expect.any(String) },
        { text: '¿Por dónde puedo empezar?', draft: expect.any(String) },
      ]);
      expect(ask.userCaptionLabel).toBe('Tú');
      expect(world.sheets).toEqual([]);
    });
    it('has local starter suggestions in the host language and respects an explicitly empty list', async () => {
      world.currentLanguage = 'es-MX';
      await act(async () => {
        renderer = create(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        );
      });
      expect(ask.contextPrompts).toEqual([
        { text: 'Ayúdame a desarrollar una idea.', draft: expect.stringContaining('una idea') },
        { text: '¿Por dónde puedo empezar?', draft: expect.stringContaining('primer paso') },
      ]);
      world.currentLanguage = 'en-US';
      await act(async () =>
        renderer?.update(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        ),
      );
      expect(ask.contextPrompts).toEqual([
        { text: 'Help me develop an idea.', draft: expect.stringContaining('an idea') },
        { text: 'Where should I start?', draft: expect.stringContaining('first step') },
      ]);
      await act(async () =>
        renderer?.update(
          <GemieAskProvider welcomeSuggestions={[]}>
            <Button />
          </GemieAskProvider>,
        ),
      );
      expect(ask.contextPrompts).toEqual([]);
      expect(world.sheets).toEqual([]);
    });

    it('accepts separate launcher copy, including an empty override, and preserves welcome card titles', async () => {
      world.canUsePrivateApi = true;
      const welcome = [
        { id: 'week', text: 'My week' },
        { id: 'notes', text: 'My notes' },
      ];
      const prompts = [
        { text: 'What changed in my notes?', draft: 'Summarize what changed in my notes today.' },
      ];
      const render = (list?: typeof prompts, buttonPrompts?: readonly string[]) => (
        <GemieAskProvider welcomeSuggestions={welcome} contextPrompts={list}>
          <Button />
          <AliaAskButton label="Ask Alia" contextPrompts={buttonPrompts} />
        </GemieAskProvider>
      );
      await act(async () => {
        renderer = create(render());
      });
      const launcher = (renderer as ReactTestRenderer | null)?.root.findByType('button');
      if (!launcher) throw new Error('Missing Alia launcher');
      expect(launcher.props.contextPrompts[0].text).toBe('Help me develop an idea.');
      await settle(() => ask.ask());
      expect(world.sheets.at(-1)?.welcomeSuggestions).toBe(welcome);
      await act(async () => renderer?.update(render(prompts)));
      expect(launcher.props.contextPrompts).toBe(prompts);
      await act(async () => renderer?.update(render(prompts, ['Review my next meeting.'])));
      expect(launcher.props.contextPrompts).toEqual(['Review my next meeting.']);
      await act(async () => renderer?.update(render([])));
      expect(launcher.props.contextPrompts).toEqual([]);
      expect(world.sheets.at(-1)?.welcomeSuggestions).toBe(welcome);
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
      expect(sheet?.renderWelcomeScreen).toBeUndefined();
    });

    it('opens on Alia for an entry without an id, or no key at all', async () => {
      world.canUsePrivateApi = true;
      await mount();
      await settle(() => ask.ask('alia'));
      await settle(() => ask.ask());

      expect(world.presented.map((p) => p.agent)).toEqual([undefined, undefined]);
      expect(world.sheets.at(-1)?.renderWelcomeScreen).toBe(renderWelcomeScreen);
      expect(world.sheets.at(-1)?.welcomeSuggestions).toEqual([{ id: 's', text: 'Find a flat' }]);
    });

    it('preserves the button bounds while loading the sheet, then forgets them on an ordinary open', async () => {
      world.canUsePrivateApi = true;
      await mount();
      const origin = { x: 12, y: 40, width: 124, height: 44, setCovered: vi.fn() };
      await settle(() => ask.ask(undefined, undefined, origin));
      await settle(() => ask.ask());
      expect(world.presented.map((p) => p.origin)).toEqual([origin, undefined]);
    });

    it('opens the chosen text as an editable draft with the same origin after authentication', async () => {
      const origin = { x: 12, y: 40, width: 124, height: 44 };
      await mount();
      await settle(() => ask.openDraft('Private note', origin));
      expect(world.signIn).toHaveBeenCalledOnce();
      expect(world.presented).toEqual([]);

      world.canUsePrivateApi = true;
      world.accountId = 'signed-in-account';
      await act(async () =>
        renderer?.update(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        ),
      );
      await settle(() => ask.openDraft('  Summarize my notes  ', origin));
      expect(world.presented).toEqual([
        { agent: undefined, turn: undefined, origin, draft: 'Summarize my notes' },
      ]);
      await settle(() => ask.ask());
      expect(world.presented.at(-1)?.draft).toBeUndefined();
    });

    it('opens the visible intent as a draft, and uses an ordinary opening when the button has no intent', async () => {
      world.canUsePrivateApi = true;
      await act(async () => {
        renderer = create(
          <GemieAskProvider>
            <AliaAskButton label="Ask Alia" />
          </GemieAskProvider>,
        );
      });
      const origin = { x: 12, y: 40, width: 124, height: 44 };
      const button = (renderer as ReactTestRenderer | null)?.root.findByType('button');
      if (!button) throw new Error('Missing Alia launcher');
      await settle(() =>
        button.props.onPress(origin, { text: 'Inbox?', draft: 'Help me sort today’s inbox.' }),
      );
      await settle(() => button.props.onPress(origin, { text: 'Organize my week' }));
      await settle(() => button.props.onPress(origin));
      expect(world.presented.map(({ draft, turn }) => ({ draft, turn }))).toEqual([
        { draft: 'Help me sort today’s inbox.', turn: undefined },
        { draft: 'Organize my week', turn: undefined },
        { draft: undefined, turn: undefined },
      ]);
    });

    it('drops a pending draft if the active account changes while the sheet is opening', async () => {
      world.canUsePrivateApi = true;
      world.accountId = 'first-account';
      await mount();
      await settle(() => {
        ask.openDraft('Private to the first account');
        world.accountId = 'second-account';
        renderer?.update(
          <GemieAskProvider>
            <Button />
          </GemieAskProvider>,
        );
      });
      expect(world.presented).toEqual([]);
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
