/**
 * "Ask Alia", "Ask Sindi": one sheet an app mounts once, opened on any agent from anywhere in it.
 *
 * The app names the agents it offers (`agents`, by a key of its own) and configures the sheet
 * once — its host tools, renderers, words, voice, context, upsell and share. A button calls
 * `useAskGemie().ask(key, turn)`. Signed out, the sheet is not mounted (it could not call Alia):
 * `ask` opens Oxy's sign-in instead, and the person asks again once signed in.
 *
 * This module is the provider without its sheet; each entry builds one with `createAskProvider`:
 *   - `@gemies/sdk/ask` (`GemieAskProviderLazy`) loads the sheet with the first `ask`, through
 *     the one `import()` that keeps the chat out of the app's entry bundle;
 *   - the root entry (`GemieAskProvider`) already holds the whole chat, so its sheet is a static
 *     import. A lazy one there would put an async chunk boundary INSIDE the SDK, and on web Metro
 *     hoists every module two async chunks share into `__common.js`, loaded at first paint: an app
 *     that lazy-loads the root entry would get the chat in its first paint instead of its own chunk.
 * Both read and write the one context below, so `useAskGemie` works under either.
 */

import { useAuth, useOxy } from '@oxy.so/services/ui/client';
import {
  type ComponentType,
  createContext,
  forwardRef,
  type ReactNode,
  type RefAttributes,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { YOU_LABEL } from '../lib/you-label';
import { isGemieCall } from '../lib/alia-gemie';
import type { AliaSheetVoice } from '../hooks/useAliaVoicePresentation';
import type { AliaButtonSuggestion } from '../hooks/useAliaSuggestions';
import type { GemieTurn } from '../hooks/useChatComposer';
import type { GemieChatSheetProps, GemieChatSheetRef, GemieSheetOrigin } from './GemieChatSheet';
import type { GemieAskOpening, GemieAskSheetProps } from './GemieAskSheet';

/** The agents an app offers, by its own key. An entry without `id` is Alia. */
export type GemieAskAgents = Readonly<Record<string, { id?: string }>>;

export interface GemieAskProviderProps
  extends Pick<
    GemieChatSheetProps,
    | 'app'
    | 'hostTools'
    | 'toolRenderers'
    | 'chartCards'
    | 'labels'
    | 'voice'
    | 'clientContext'
    | 'onFeatureLocked'
    | 'onShare'
    | 'model'
    | 'apiUrl'
    | 'topToolbarMenu'
    | 'recentConversations'
    | 'renderWelcomeScreen'
  > {
  /** The agents `ask` opens, by key. Omitted, the sheet only ever opens on Alia. */
  agents?: GemieAskAgents;
  /** Suggestions for the launcher, with an optional longer draft. An empty list disables its fixed suggestions. */
  contextPrompts?: GemieAsk['contextPrompts'];
  /** The lines offered over Alia's empty composer; an agent offers its own starters. */
  welcomeSuggestions?: GemieChatSheetProps['welcomeSuggestions'];
  children: ReactNode;
}

export interface GemieAsk {
  /** The active Alia voice session, including while its sheet is minimized. */
  aliaVoice: AliaSheetVoice | null;
  /** The launcher's fixed suggestions. The host may supply its own set, including an empty one. */
  contextPrompts?: readonly (string | AliaButtonSuggestion)[];
  /** Localized name used for the person's own voice captions. */
  userCaptionLabel?: string;
  /**
   * Open the sheet on the agent `agentKey` (omitted, Alia), with `turn` already sent when given
   * ("ask Sindi about this listing"). Signed out, opens Oxy's sign-in instead.
   */
  ask: (agentKey?: string, turn?: GemieTurn, origin?: GemieSheetOrigin) => void;
  /** Open Alia with editable text in the composer. An active Alia voice session resumes. */
  openDraft: (text: string, origin?: GemieSheetOrigin) => void;
  /** Open the sheet on the agent `agentKey` (omitted, Alia), on its stored conversation `conversationId`. */
  resume: (agentKey: string | undefined, conversationId: string) => void;
  /**
   * Close the sheet — a host tool that changed the page under it shows the person the result, once
   * the turn has been written.
   */
  dismiss: () => void;
}

const NO_CONTEXT_PROMPTS = [] as const;
/** Small, local starter set for the Ask entry, available before the chat bundle loads. */
const LAUNCHER_PROMPTS = {
  en: [
    {
      text: 'Help me develop an idea.',
      draft: 'Help me think through an idea. Ask me what I have in mind.',
    },
    {
      text: 'Where should I start?',
      draft: 'Help me choose a first step. Ask me what I want to achieve.',
    },
  ],
  es: [
    {
      text: 'Ayúdame a desarrollar una idea.',
      draft: 'Ayúdame a ordenar una idea. Pregúntame qué tengo en mente.',
    },
    {
      text: '¿Por dónde puedo empezar?',
      draft: 'Ayúdame a elegir un primer paso. Pregúntame qué quiero conseguir.',
    },
  ],
} as const satisfies Record<'en' | 'es', readonly AliaButtonSuggestion[]>;

const AskContext = createContext<GemieAsk | null>(null);

/** The app's way to open its one Alia sheet. Must be used under `GemieAskProvider`. */
export function useAskGemie(): GemieAsk {
  const ask = useContext(AskContext);
  if (ask === null) throw new Error('useAskGemie must be used within a GemieAskProvider');
  return ask;
}

/** The opening that waits for the sheet of agent `key` to be the one mounted. */
interface Opening extends GemieAskOpening {
  accountId: string | undefined;
  key: string | undefined;
}

/** The sheet a provider mounts: `GemieAskSheet`, imported statically or behind `lazy` + `Suspense`. */
export type AskSheetComponent = ComponentType<
  GemieAskSheetProps & RefAttributes<GemieChatSheetRef>
>;

/**
 * Builds the provider around `Sheet`. `preload`, when given, fetches the sheet's module in the
 * background once signed in, so the first `ask` does not wait on the network.
 */
export function createAskProvider(Sheet: AskSheetComponent, preload?: () => Promise<unknown>) {
  /**
   * Mounts the app's one sheet. Its ref is the same `GemieAsk` as `useAskGemie()`, for the code
   * that configures the sheet and so sits above it — a host-tool executor that closes it.
   */
  return forwardRef<GemieAsk, GemieAskProviderProps>(function GemieAskProvider(
    {
      agents,
      contextPrompts: suppliedPrompts,
      welcomeSuggestions,
      renderWelcomeScreen,
      children,
      labels,
      ...sheet
    },
    ref,
  ) {
    const { canUsePrivateApi, signIn } = useAuth();
    const { currentLanguage, user } = useOxy();
    const accountId = user?.id;
    const localizedLabels = useMemo(
      () => ({ ...labels, locale: labels?.locale ?? currentLanguage }),
      [labels, currentLanguage],
    );
    const sheetRef = useRef<GemieChatSheetRef>(null);
    const [opening, setOpening] = useState<Opening | null>(null);
    const [current, setCurrent] = useState<string | undefined>(undefined);
    /** Nothing is mounted before the first `ask`. */
    const [aliaVoice, setAliaVoice] = useState<AliaSheetVoice | null>(null);
    const [asked, setAsked] = useState(false);
    const agentsRef = useRef(agents);
    agentsRef.current = agents;

    const open = useCallback(
      (agentKey: string | undefined, request: Omit<GemieAskOpening, 'serial'>) => {
        if (agentKey !== undefined && agentsRef.current?.[agentKey] === undefined) {
          throw new Error(`GemieAskProvider has no agent "${agentKey}"`);
        }
        if (!canUsePrivateApi) {
          void signIn().catch(() => undefined);
          return;
        }
        setAsked(true);
        setCurrent(agentKey);
        setOpening((previous) => ({
          key: agentKey,
          ...request,
          accountId,
          serial: (previous?.serial ?? 0) + 1,
        }));
      },
      [canUsePrivateApi, signIn, accountId],
    );
    const ask = useCallback(
      (agentKey?: string, turn?: GemieTurn, origin?: GemieSheetOrigin) =>
        open(agentKey, { turn, origin }),
      [open],
    );
    const openDraft = useCallback(
      (text: string, origin?: GemieSheetOrigin) =>
        open(undefined, { turn: undefined, origin, draft: text.trim() || undefined }),
      [open],
    );
    const resume = useCallback(
      (agentKey: string | undefined, conversationId: string) =>
        open(agentKey, { turn: undefined, conversationId }),
      [open],
    );
    const dismiss = useCallback(() => sheetRef.current?.dismiss(), []);

    const opened = useCallback(() => setOpening(null), []);

    // Signed in, the sheet's module comes down in the background, ahead of the first `ask`.
    useEffect(() => {
      if (canUsePrivateApi && preload !== undefined) void preload().catch(() => undefined);
    }, [canUsePrivateApi]);

    useEffect(() => {
      // A pending lazy opening belongs to the person who pressed, including its private draft.
      if (!canUsePrivateApi || opening?.accountId !== accountId) setOpening(null);
    }, [canUsePrivateApi, accountId, opening]);

    const agentId = current === undefined ? undefined : agents?.[current]?.id;
    const agent = useMemo(() => (agentId === undefined ? undefined : { id: agentId }), [agentId]);
    const visibleVoice = canUsePrivateApi && !isGemieCall(agentId) ? aliaVoice : null;
    const language =
      (localizedLabels.locale ?? 'en').toLowerCase().split('-')[0] === 'es' ? 'es' : 'en';
    // Welcome cards can have short category titles. The launcher has its own sentences and drafts.
    const contextPrompts =
      suppliedPrompts ??
      (welcomeSuggestions?.length === 0 ? NO_CONTEXT_PROMPTS : LAUNCHER_PROMPTS[language]);
    const userCaptionLabel = labels?.t?.('chat.searchThreadYou') ?? YOU_LABEL[language];
    const value = useMemo<GemieAsk>(
      () => ({
        ask,
        openDraft,
        resume,
        dismiss,
        aliaVoice: visibleVoice,
        contextPrompts,
        userCaptionLabel,
      }),
      [ask, openDraft, resume, dismiss, visibleVoice, contextPrompts, userCaptionLabel],
    );
    useImperativeHandle(ref, () => value, [value]);

    return (
      <AskContext.Provider value={value}>
        {children}
        {canUsePrivateApi && asked ? (
          <Sheet
            key={JSON.stringify([accountId, agentId])}
            ref={sheetRef}
            {...sheet}
            labels={localizedLabels}
            onAliaVoiceChange={setAliaVoice}
            agent={agent}
            welcomeSuggestions={agent === undefined ? welcomeSuggestions : undefined}
            renderWelcomeScreen={isGemieCall(agentId) ? undefined : renderWelcomeScreen}
            // A different agent is a new sheet: the opening waits for that one to mount.
            opening={
              opening !== null && opening.key === current && opening.accountId === accountId
                ? opening
                : null
            }
            onOpened={opened}
          />
        ) : null}
      </AskContext.Provider>
    );
  });
}
