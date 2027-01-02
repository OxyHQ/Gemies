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
  createRef,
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
import type { GemieTurn } from '../hooks/useChatComposer';
import type { GemieChatSheetProps, GemieChatSheetRef } from './GemieChatSheet';
import type { GemieAskOpening, GemieAskSheetProps } from './GemieAskSheet';
import { AskLauncherContext, type AskLauncherOrigin, createAskLauncher } from './ask-launcher';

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
    | 'headerMenu'
    | 'recentConversations'
  > {
  /** The agents `ask` opens, by key. Omitted, the sheet only ever opens on Alia. */
  agents?: GemieAskAgents;
  /** Start loading a lazy sheet on sign-in (default) or wait for the first request. */
  preload?: boolean;
  /** The lines offered over Alia's empty composer; an agent offers its own starters. */
  welcomeSuggestions?: GemieChatSheetProps['welcomeSuggestions'];
  /** A stack of editable proposals in place of Alia's welcome lines. Only for the main Ask sheet. */
  welcomeCards?: GemieAskSheetProps['welcomeCards'];
  children: ReactNode;
}

export interface GemieAsk {
  /**
   * Open the sheet on the agent `agentKey` (omitted, Alia), with `turn` already sent when given
   * ("ask Sindi about this listing"). Signed out, opens Oxy's sign-in instead.
   */
  ask: (agentKey?: string, turn?: GemieTurn) => void;
  /** Offer an editable suggestion in Alia's empty composer. Never sends or replaces a draft. */
  askDraft: (text: string) => void;
  /** Present from this button. A minimized session always wins over an offered draft. */
  openLauncher: (origin: AskLauncherOrigin, draft?: string) => void;
  /** Whether the launcher can offer a suggestion. For a visitor it opens sign-in only. */
  readonly canSuggestDraft: boolean;
  /** Start a foreground call from an explicit press, through the sheet's normal voice gate. */
  startVoice: () => void;
  /** Put the current reply or call in the visible launcher. An ordinary dismissal closes it. */
  minimize: () => void;
  /** Return to the same conversation, without redialling or sending another turn. */
  resumeSession: () => void;
  /** Hang up a live call, including one in the launcher. */
  endVoice: () => void;
  /** Toggle transmission of microphone audio in the active call. */
  toggleMute: () => void;
  /** Open the sheet on the agent `agentKey` (omitted, Alia), on its stored conversation `conversationId`. */
  resume: (agentKey: string | undefined, conversationId: string) => void;
  /**
   * Close the sheet — a host tool that changed the page under it shows the person the result, once
   * the turn has been written.
   */
  dismiss: () => void;
}

const AskContext = createContext<GemieAsk | null>(null);

/** The app's way to open its one Alia sheet. Must be used under `GemieAskProvider`. */
export function useAskGemie(): GemieAsk {
  const ask = useContext(AskContext);
  if (ask === null) throw new Error('useAskGemie must be used within a GemieAskProvider');
  return ask;
}

/** A pending opening and the sheet it belongs to must never follow an account change. */
interface Session {
  account: string | undefined;
  key: string | undefined;
  opening: GemieAskOpening | null;
  presented: boolean;
}

/** The sheet a provider mounts: `GemieAskSheet`, imported statically or by a deferred entry. */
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
    { agents, welcomeSuggestions, welcomeCards, children, labels, preload: warm = true, ...sheet },
    ref,
  ) {
    const { canUsePrivateApi, isPrivateApiPending, signIn, user } = useAuth();
    const account = user?.id;
    const { currentLanguage } = useOxy();
    const localizedLabels = useMemo(
      () => ({ ...labels, locale: labels?.locale ?? currentLanguage }),
      [labels, currentLanguage],
    );
    // Stale controls and transcript subscriptions belong to the previous account alone.
    const owner = useMemo(
      () => ({
        account,
        canUsePrivateApi,
        launcher: createAskLauncher(),
        sheetRef: createRef<GemieChatSheetRef>(),
      }),
      [account, canUsePrivateApi],
    );
    const currentOwner = useRef(owner);
    currentOwner.current = owner;
    const { launcher, sheetRef } = owner;
    const [session, setSession] = useState<Session | null>(null);
    const [preloaded, setPreloaded] = useState(preload === undefined);
    const [draftReady, setDraftReady] = useState<string | null>(null);
    const active = canUsePrivateApi && session?.account === account ? session : null;
    const current = active?.key;
    useEffect(() => {
      if (session && !active) setSession(null);
    }, [session, active]);
    const agentsRef = useRef(agents);
    agentsRef.current = agents;

    const open = useCallback(
      (agentKey: string | undefined, request: Omit<GemieAskOpening, 'serial'>) => {
        if (currentOwner.current !== owner) return;
        if (request.draft !== undefined && (!request.draft.trim() || isPrivateApiPending)) return;
        if (agentKey !== undefined && agentsRef.current?.[agentKey] === undefined) {
          throw new Error(`GemieAskProvider has no agent "${agentKey}"`);
        }
        if (!canUsePrivateApi) {
          void signIn().catch(() => undefined);
          return;
        }
        setSession((previous) => {
          // A second press, even in the same frame, must not replace an opening or a call.
          if (request.draft !== undefined && previous?.presented) return previous;
          if (request.voiceRequestedAt !== undefined && previous?.opening) return previous;
          return {
            account,
            key: agentKey,
            opening: { ...request, serial: (previous?.opening?.serial ?? 0) + 1 },
            presented: true,
          };
        });
      },
      [account, canUsePrivateApi, isPrivateApiPending, owner, signIn],
    );
    const ask = useCallback(
      (agentKey?: string, turn?: GemieTurn) => open(agentKey, { turn }),
      [open],
    );
    const askDraft = useCallback(
      (draft: string) => open(undefined, { turn: undefined, draft }),
      [open],
    );
    const openLauncher = useCallback(
      (origin: AskLauncherOrigin, draft?: string) => {
        if (launcher.read()) sheetRef.current?.present(undefined, origin);
        else open(undefined, { turn: undefined, origin, draft });
      },
      [open, launcher, sheetRef],
    );
    const resume = useCallback(
      (agentKey: string | undefined, conversationId: string) =>
        open(agentKey, { turn: undefined, conversationId }),
      [open],
    );
    const dismiss = useCallback(() => {
      if (currentOwner.current !== owner) return;
      sheetRef.current?.dismiss();
      setSession((previous) => (previous?.opening ? null : previous));
    }, [sheetRef, owner]);
    const startVoice = useCallback(() => {
      if (!isPrivateApiPending && sheet.voice !== false)
        open(undefined, { turn: undefined, voiceRequestedAt: Date.now() });
    }, [open, isPrivateApiPending, sheet.voice]);
    const minimize = useCallback(() => sheetRef.current?.minimize?.(), [sheetRef]);
    const resumeSession = useCallback(() => {
      if (launcher.read()) sheetRef.current?.present();
    }, [launcher, sheetRef]);
    const endVoice = useCallback(() => {
      if (currentOwner.current !== owner) return;
      sheetRef.current?.endVoice?.();
      setSession((previous) =>
        previous?.opening?.voiceRequestedAt !== undefined ? null : previous,
      );
    }, [sheetRef, owner]);
    const toggleMute = useCallback(() => sheetRef.current?.toggleMute?.(), [sheetRef]);

    const opened = useCallback(() => {
      setSession((previous) => (previous ? { ...previous, opening: null } : previous));
    }, []);
    const dismissed = useCallback(() => {
      setSession((previous) => (previous ? { ...previous, presented: false } : previous));
    }, []);

    // Signed in, the sheet's module comes down in the background, ahead of the first `ask`.
    useEffect(() => {
      if (warm && canUsePrivateApi && !preloaded && preload !== undefined) {
        void preload()
          .then(() => setPreloaded(true))
          .catch(() => undefined);
      }
    }, [canUsePrivateApi, preloaded, warm]);

    const agentId = current === undefined ? undefined : agents?.[current]?.id;
    const agent = useMemo(() => (agentId === undefined ? undefined : { id: agentId }), [agentId]);
    // On a cold launcher the draft store is still in the unloaded sheet. Its authoritative
    // empty-and-idle check runs again on presentation before a single character is written.
    const cold = !warm && !preloaded && active === null;
    const canSuggestDraft =
      !isPrivateApiPending &&
      (!canUsePrivateApi || (!!account && (cold || draftReady === account) && !active?.presented));
    const value = useMemo<GemieAsk>(
      () => ({
        ask,
        askDraft,
        openLauncher,
        canSuggestDraft,
        resume,
        dismiss,
        startVoice,
        minimize,
        resumeSession,
        endVoice,
        toggleMute,
      }),
      [
        ask,
        askDraft,
        openLauncher,
        canSuggestDraft,
        resume,
        dismiss,
        startVoice,
        minimize,
        resumeSession,
        endVoice,
        toggleMute,
      ],
    );
    useImperativeHandle(ref, () => value, [value]);

    return (
      <AskContext.Provider value={value}>
        <AskLauncherContext.Provider value={launcher}>{children}</AskLauncherContext.Provider>
        {canUsePrivateApi && (preloaded || active) ? (
          <Sheet
            key={agentId ?? 'alia'}
            ref={sheetRef}
            {...sheet}
            labels={localizedLabels}
            agent={agent}
            account={account}
            launcher={agent === undefined && account ? launcher : undefined}
            asked={active !== null}
            onDraftReady={setDraftReady}
            onDismiss={dismissed}
            welcomeSuggestions={agent === undefined ? welcomeSuggestions : undefined}
            welcomeCards={agent === undefined ? welcomeCards : undefined}
            // A different agent is a new sheet: the opening waits for that one to mount.
            opening={active?.opening ?? null}
            onOpened={opened}
          />
        ) : null}
      </AskContext.Provider>
    );
  });
}
