import { createContext, type ReactNode, useContext, useMemo, useRef } from 'react';
import { GEMIES_API_URL } from '../lib/origins';
import type { ApprovalDecision, ApprovalDetails, ApprovalGrant } from './approvals';
import type { TurnCheckpointList, TurnRevertAnswer } from './thread/checkpoints';
import type { AgentRun } from './types';
import { GemieRealtimeProvider } from '../realtime/react';
import { InjectedSessionProvider } from './session';
import type { GemieSupport, GemieSupportProfile } from './support';

/**
 * Where a signed-out session keeps its conversations, per account. The host
 * binds it to the signed-in account; unbound it reads nothing and writes
 * nothing. `AccountScopedKey` in the Alia app is one.
 */
export interface OfflineConversationStore {
  getItem(): Promise<string | null>;
  setItem(value: string): Promise<void>;
}

/** An artifact a tool produced (a generated file, a canvas), for the host to show beside the thread. */
export interface GemieArtifact {
  id: string;
  type: string;
  content: unknown;
  title: string;
  timestamp: number;
}

/**
 * A turn answered on a lighter model because the person's credits ran out (`alia.credits_fallback`):
 * why, and that the turn's tools are paused. Gemies pays for it; the person is charged nothing.
 */
export interface GemieCreditsFallback {
  reason: 'credits';
  tools: 'paused';
}

/** The usage frame a stream ends with: the balance left and, sometimes, a spending warning. */
export interface GemieUsageFrame {
  credits_remaining?: number;
  /** Present when Gemies funded the turn because the person's credits ran out. */
  fallback?: GemieCreditsFallback;
  credit_warning?: {
    level?: string;
    daysRemaining?: unknown;
    todaySpend?: unknown;
    avgDailySpend?: unknown;
    currentModelMultiplier?: unknown;
  };
  [key: string]: unknown;
}

/** What the request carries that the host's own controls decide, read at send time. */
export interface GemieTurnRequest {
  deepResearch?: boolean;
  /**
   * `false` turns personalization off for this turn: Alia reads no memory of the person, recalls
   * nothing and offers no memory tools. The conversation is stored as usual. Only `false` is sent.
   */
  personalization?: false;
}

/** Why the thread asks its host to show the thought panel. */
export type ThoughtOpening =
  /** The reader pressed a turn's "worked for" line or a sources row. */
  | 'pressed'
  /** A running turn began using tools; offered only while the host has nothing else open. */
  | 'automatic';

/**
 * How the person speaks and likes to be spoken to: read-aloud, dictation and calls all use it.
 * Each is the server's or the platform's own default when absent.
 */
export interface SpeechPreferences {
  voice?: 'male' | 'female';
  tone?: 'brief' | 'chill' | 'default';
  /** The language spoken and dictated, a BCP 47 tag; the platform's own when absent. */
  language?: string;
}

/**
 * Everything the conversation runtime needs from the app around it, as typed
 * callbacks. Every member is optional: a host that omits one gets the plain
 * behaviour (no navigation, no artifacts panel, no credits). The Alia app and
 * the sheet mount the SAME runtime and differ only in what they put here.
 */
export interface GemieRuntimeHost {
  /** Device facts sent as `X-Device-Info`, so the model's `getDeviceInfo` tool can answer. */
  deviceInfo?: () => Promise<unknown>;
  /** The modes the host's composer controls own; read when the turn is sent, not when it is built. */
  turnRequest?: () => GemieTurnRequest;
  /** A turn is about to be sent: from the composer, a retry, an edit or a regenerate. */
  onTurnStart?: () => void;
  /**
   * A turn this runtime sent has stopped streaming: it finished, was stopped, or failed. Called
   * exactly once per turn, after the stream has settled, and only while the conversation that
   * sent it is still mounted: a surface that left mid-turn is never called back for it.
   */
  onTurnEnd?: () => void;
  /** Real answer text just arrived (throttled): a haptic tick. */
  onOutput?: () => void;
  /** The stream's usage frame: credits left and the spending warning. */
  onUsage?: (usage: GemieUsageFrame) => void;
  /**
   * The turn about to stream is on the credits fallback: a lighter model with tools paused. Sent
   * before the first token, so the host can say so while the answer arrives.
   */
  onCreditsFallback?: (fallback: GemieCreditsFallback) => void;
  /** A tool finished; `name` is the tool, `output` its structural result. */
  onToolResult?: (result: {
    toolCallId: string;
    name: string | undefined;
    output: unknown;
  }) => void;
  /** A tool produced something worth its own panel. */
  onArtifact?: (artifact: GemieArtifact) => void;
  /** What this turn put in the context window (`alia.context`), raw. */
  onContext?: (conversationId: string | null, payload: unknown) => void;
  /**
   * An agent's feature gate refused what the person tried (`feature_entitlement_required`, or a
   * locked row of the attach menu): `key` is the feature, e.g. `attachments.documents`. The host
   * shows its own upsell; the person's words stay in the composer.
   */
  onFeatureLocked?: (key: string) => void;
  /** A delegated agent started a run of its own for this turn. */
  onAgentTurn?: (turn: AgentRun & { conversationId: string | null }) => void;
  /**
   * The person answered a coding CLI that asked for permission to run something on their own
   * computer (`alia.cli_permission_request`, ADR 0043). The host carries the answer to Gemies; the
   * promise rejects when it could not be sent, and with `ApprovalExpiredError` when the question is
   * no longer open. `details` carries the agent's own option when the person picked one, and the
   * words that go to the agent with a denial. Omitted, the request is shown with no way to answer.
   */
  onApprovalDecision?(
    requestId: string,
    agentId: string,
    decision: ApprovalDecision,
    details?: ApprovalDetails,
  ): Promise<void>;
  /**
   * What the person allowed for the rest of this conversation's session with a coding CLI
   * ("always allow this session"). Read after such an answer, and shown in the thread with a way
   * to take each one back. Omitted, nothing is listed.
   */
  listApprovalGrants?(agentId: string, conversationId: string): Promise<readonly ApprovalGrant[]>;
  /** Takes one allowance back: the next such question is asked again. */
  revokeApprovalGrant?(agentId: string, grantId: string): Promise<void>;
  /**
   * A coding agent's checkpoints in a conversation: what each write turn changed, for the "whole
   * conversation" view of its changes. Omitted, a turn's changes are shown from the thread alone.
   */
  listTurnCheckpoints?(agentId: string, conversationId: string): Promise<TurnCheckpointList>;
  /**
   * Puts the agent's folder back to how it was before a turn, the later ones with it. Offered only
   * where Gemies says reverting is available. Answers why when it is refused; throws when the
   * request itself failed.
   */
  revertTurnCheckpoint?(agentId: string, checkpointId: string): Promise<TurnRevertAnswer>;
  /** The agent's row in the host's list, ahead of the server: your line, then her answer. */
  onTurnPreview?: (agentId: string | null | undefined, text: string) => void;
  /**
   * Show where the work of a turn is read — the host's right panel — now that the thread selected
   * one (`useThoughtStore`; the panel is `ThoughtPanel`). Return `false` to decline an
   * `automatic` opening because something else is open. A host without it has no thought panel:
   * the thread draws the "worked for" line as text and never opens one.
   */
  showThought?: (opening: ThoughtOpening) => boolean;
  /** A scheduled-task card in the thread was pressed: show that task. Omitted, the card is not pressable. */
  openAutomation?: (automationId: string) => void;
  /** The URL of a site's cached icon for the work log's sources, or nothing for Bloom's quiet dot. */
  faviconUrl?: (url: string) => string | null | undefined;
  /** The runtime created or chose a conversation: show it. Omitted, the host shows nothing new. */
  openConversation?: (conversationId: string) => void;
  /** The open conversation is gone (deleted elsewhere, or a first send failed): leave it. */
  closeConversation?: () => void;
}

export interface GemieRuntimeConfig {
  /** The Gemies API origin. Every route the SDK calls hangs off it, under `/v1` (`routes.ts`). */
  apiUrl: string;
  /** The offline copy of the conversations, when the host keeps one. */
  offline: OfflineConversationStore | null;
  /**
   * The `fetch` a turn is streamed with. React Native's own cannot stream a
   * body; Expo's (`expo/fetch`) can. Omitted, the platform's.
   */
  streamFetch: typeof fetch | undefined;
  /** How read-aloud, dictation and calls speak; omitted, the server's and the platform's defaults. */
  speech: SpeechPreferences;
  host: GemieRuntimeHost;
  /**
   * The Oxy app the chat is embedded in, by its slug (`^[a-z][a-z0-9-]{0,31}$`): `homiio`,
   * `mercaria`. A conversation it starts is labelled with it, and its host tools are this app's.
   * Omitted, the chat is Alia's own and its conversations carry no app (`docs/agent-embedding.md`
   * §6). A label for listing, never authority: which app a request comes from is proven by the
   * app assertion, not by this.
   */
  app: string | undefined;
  /** Set where the chat is a support desk: one gemie and its conversation, nothing else. */
  support: GemieSupportProfile | null;
}

export interface GemieRuntimeProviderProps
  extends Partial<Omit<GemieRuntimeConfig, 'host' | 'support'>> {
  host?: GemieRuntimeHost;
  /**
   * Makes every chat below a support chat (see {@link GemieSupport}): locked to one gemie, with the
   * host's injected session when it carries a `credential`. It starts clean: the host callbacks and
   * the offline copy of an outer provider belong to the app's own chat and are not inherited.
   */
  support?: GemieSupport;
  children: ReactNode;
}

const DEFAULT_CONFIG: GemieRuntimeConfig = {
  apiUrl: GEMIES_API_URL,
  offline: null,
  streamFetch: undefined,
  speech: {},
  host: {},
  app: undefined,
  support: null,
};

const NO_HOST: GemieRuntimeHost = {};

const GemieRuntimeContext = createContext<GemieRuntimeConfig>(DEFAULT_CONFIG);

/**
 * Configure the conversation runtime for everything below. Providers nest and
 * merge: what a nearer one leaves out, the outer one (or the default) answers.
 * The sheet and the screen mount one from their own props; the Alia app mounts
 * one above its routes, so its sidebar and its conversation read the same
 * conversations through the same hooks.
 */
export function GemieRuntimeProvider({
  apiUrl,
  offline,
  streamFetch,
  speech,
  host,
  app,
  support,
  children,
}: GemieRuntimeProviderProps) {
  const outer = useContext(GemieRuntimeContext);
  const opensSupport = support !== undefined;
  const inheritedHost = opensSupport ? NO_HOST : outer.host;
  const inheritedOffline = opensSupport ? null : outer.offline;
  // By its fields, so a host that writes the option inline does not re-render the chat with it.
  const { agentId, name, footer, draft } = support ?? {};
  const asksHuman = support?.onRequestHuman !== undefined;
  const latestSupport = useRef(support);
  latestSupport.current = support;
  const profile = useMemo<GemieSupportProfile | null>(
    () =>
      agentId === undefined || name === undefined
        ? outer.support
        : {
            agentId,
            name,
            footer,
            draft,
            onHandoff: (handoff) => latestSupport.current?.onHandoff?.(handoff),
            ...(asksHuman
              ? { onRequestHuman: (request) => latestSupport.current?.onRequestHuman?.(request) }
              : {}),
          },
    [agentId, name, footer, draft, asksHuman, outer.support],
  );
  const restricted = profile !== null;
  const mergedHost = useMemo<GemieRuntimeHost>(() => {
    const merged = host === undefined ? inheritedHost : { ...inheritedHost, ...host };
    return restricted ? supportHost(merged) : merged;
  }, [host, inheritedHost, restricted]);
  const value = useMemo<GemieRuntimeConfig>(
    () => ({
      apiUrl: apiUrl ?? outer.apiUrl,
      offline: offline === undefined ? inheritedOffline : offline,
      streamFetch: streamFetch ?? outer.streamFetch,
      speech: speech ?? outer.speech,
      host: mergedHost,
      app: app ?? outer.app,
      support: profile,
    }),
    [apiUrl, offline, inheritedOffline, streamFetch, speech, mergedHost, app, profile, outer],
  );
  const runtime = (
    <GemieRuntimeContext.Provider value={value}>
      {/* The account's one realtime connection, for everything below (`docs/realtime.mdx`). */}
      <GemieRealtimeProvider apiUrl={value.apiUrl} enabled={!restricted}>
        {children}
      </GemieRealtimeProvider>
    </GemieRuntimeContext.Provider>
  );
  return support?.credential === undefined ? (
    runtime
  ) : (
    // Another gemie is another desk: nothing of the last one's conversation carries over.
    <InjectedSessionProvider key={support.agentId} credential={support.credential}>
      {runtime}
    </InjectedSessionProvider>
  );
}

/** What a turn of a support chat may not carry or ask for, whatever the host brings. */
function supportHost({
  deviceInfo: _deviceInfo,
  turnRequest: _turnRequest,
  onApprovalDecision: _onApprovalDecision,
  listApprovalGrants: _listApprovalGrants,
  revokeApprovalGrant: _revokeApprovalGrant,
  listTurnCheckpoints: _listTurnCheckpoints,
  revertTurnCheckpoint: _revertTurnCheckpoint,
  openAutomation: _openAutomation,
  ...host
}: GemieRuntimeHost): GemieRuntimeHost {
  return host;
}

/** The runtime's configuration: the nearest provider's, or the defaults. */
export function useGemieRuntime(): GemieRuntimeConfig {
  return useContext(GemieRuntimeContext);
}

/** The gemie a chat talks to: the support desk's own, which nothing overrides, or the one asked for. */
export function useLeadId<T extends string | null | undefined>(agentId: T): string | T {
  const { support } = useGemieRuntime();
  return support?.agentId ?? agentId;
}

/**
 * The draft an empty chat writes in. A support desk's is its own, so words typed to it never show in
 * the app's new chat, nor the other way round.
 */
export function useNewChatDraftTarget(): string | null {
  const { support } = useGemieRuntime();
  return support ? `surface:support:${support.agentId}` : null;
}
