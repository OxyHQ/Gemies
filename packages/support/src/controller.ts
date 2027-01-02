import {
  type ActionApproval,
  createSession,
  decideApproval,
  fetchIdentity,
  listApprovals,
  listOwnTickets,
  readTicket,
  requestHandoff,
  streamChat,
  type SupportFetch,
  type SupportIdentity,
  SupportRequestError,
  type TicketStatus,
  type WireMessage,
  writeTicket,
} from './client';
import { isValidEmail, type NormalizedSupportConfig } from './config';
import type { ChallengeRequest } from './turnstile';

export type { SupportIdentity };

export interface SupportMessage {
  id: string;
  /** `staff`: a person on the team, written to the conversation after a handoff. */
  role: 'user' | 'assistant' | 'staff';
  /** Who on the team wrote a `staff` message, when the server says. */
  author?: string;
  content: string;
  /** `opening` is the local greeting: drawn in the visitor's language, never sent to the assistant. */
  kind?: 'opening';
}

export type SupportApproval = ActionApproval & { deciding?: boolean };

export interface SupportState {
  isOpen: boolean;
  /** The panel has been opened at least once; the widget is not loaded before. */
  hasOpened: boolean;
  /** Whether the last request carried a session token. */
  signedIn: boolean;
  turn: 'idle' | 'streaming';
  /**
   * `unavailable`: chat is off (the human check could not run, or the assistant's budget is spent);
   * the form for a person opens.
   */
  error: null | 'network' | 'generic' | 'ticket' | 'unavailable';
  /** Who answers, and the human check, as the server says; `null` until it has (or when it cannot). */
  identity: SupportIdentity | null;
  /** The human check is running, before a signed-out visitor's first message. */
  checking: boolean;
  messages: readonly SupportMessage[];
  /**
   * The request for a person this conversation became. While it is not closed, what the visitor
   * writes goes to the team, not to the assistant, and the team's answers appear in `messages`.
   */
  ticket: { id: string; status: TicketStatus } | null;
  /** Text waiting in the composer (from `startConversation(draft)`). */
  draft: string;
  /** Changes whenever `draft` is set by the host, so the composer takes it even if it is equal. */
  draftVersion: number;
  /** Assistant answers that finished while the panel was closed. */
  unread: number;
  handoff: {
    visible: boolean;
    status: 'idle' | 'sending' | 'sent' | 'error';
    error: null | 'email' | 'generic';
  };
  approvals: readonly SupportApproval[];
  sessionId: string;
  conversationId: string | undefined;
}

export interface SupportController {
  getState(): SupportState;
  subscribe(listener: () => void): () => void;
  getConfig(): NormalizedSupportConfig;
  /**
   * Asks the server who answers (`GET /support/identity`). The views call it when they mount; it is
   * quiet, keeps the answer, and tries once more at the next `open()` if it failed.
   */
  loadIdentity(): Promise<void>;
  /** Where the human check is drawn: an element of the panel, or `null` when the panel is gone. */
  setChallengeHost(host: HTMLElement | null): void;
  /** Replaces the configuration (callbacks, locale, branding) without losing the conversation. */
  setConfig(config: NormalizedSupportConfig): void;
  open(): void;
  close(): void;
  toggle(): void;
  /** Opens the panel on a fresh conversation, with `draft` in the composer (not sent). */
  startConversation(draft?: string): void;
  send(text: string): Promise<void>;
  /** Asks the assistant again after a failed turn. */
  retry(): Promise<void>;
  openHandoff(): void;
  closeHandoff(): void;
  requestHandoff(input?: { email?: string; reason?: string }): Promise<void>;
  decideApproval(id: string, decision: 'approve' | 'reject'): Promise<void>;
  /** Abandons the answer in flight; the conversation and the listeners stay. */
  stop(): void;
  /** Stops anything in flight and forgets every listener. */
  destroy(): void;
}

export interface SupportControllerDeps {
  fetch?: SupportFetch;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Passes the human check and returns its token. Defaults to Cloudflare Turnstile. */
  verify?: (request: ChallengeRequest) => Promise<string>;
}

/** How long the identity may take before the widget goes on without it. */
const IDENTITY_TIMEOUT_MS = 8000;

const defaultVerify = (request: ChallengeRequest): Promise<string> =>
  import('./turnstile').then(({ solveChallenge }) => solveChallenge(request));

const unavailable = (): SupportRequestError =>
  new SupportRequestError('http', 'Unavailable', undefined, 'unavailable');

const codeOf = (error: unknown): string | undefined =>
  error instanceof SupportRequestError ? error.code : undefined;

let counter = 0;
const nextId = (): string => {
  counter += 1;
  return `m${counter}`;
};

function randomId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function defaultStorage(): SupportControllerDeps['storage'] {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** One id per browser tab and tenant, so a reload continues the same support session. */
function loadSessionId(tenantId: string, storage: SupportControllerDeps['storage']): string {
  const key = `oxy-support:${tenantId}:session`;
  try {
    const stored = storage?.getItem(key);
    if (stored && /^[\w-]{8,64}$/.test(stored)) return stored;
    const fresh = randomId();
    storage?.setItem(key, fresh);
    return fresh;
  } catch {
    return randomId();
  }
}

const opening = (): SupportMessage => ({
  id: nextId(),
  role: 'assistant',
  content: '',
  kind: 'opening',
});

export function createSupportController(
  initialConfig: NormalizedSupportConfig,
  deps: SupportControllerDeps = {},
): SupportController {
  let config = initialConfig;
  const fetcher: SupportFetch = (input, init) => (deps.fetch ?? globalThis.fetch)(input, init);
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const listeners = new Set<() => void>();
  let inflight: AbortController | undefined;
  let destroyed = false;
  let token: string | null = null;
  let challengeHost: HTMLElement | null = null;
  /** A signed-out visitor's session: the token and when to stop trusting it. */
  let session: string | null = null;
  let identityTries = 0;
  let identityLoading: Promise<void> | undefined;

  let state: SupportState = {
    isOpen: false,
    hasOpened: false,
    signedIn: false,
    turn: 'idle',
    error: null,
    identity: null,
    checking: false,
    messages: [opening()],
    draft: '',
    draftVersion: 0,
    unread: 0,
    handoff: { visible: false, status: 'idle', error: null },
    approvals: [],
    ticket: null,
    sessionId: loadSessionId(initialConfig.tenantId, storage),
    conversationId: undefined,
  };

  /* The request for a person. Its secret (a visitor's only way back in) lives in this tab's storage
     and in memory, and nowhere a host can read; a signed-in person needs none. */
  const ticketKey = `oxy-support:${initialConfig.tenantId}:ticket`;
  let ticketSecret: string | null = null;
  let ticketCursor: string | null = null;
  const seen = new Set<string>();
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let syncing = false;
  let restoring = false;

  const saveTicket = (id: string | null): void => {
    try {
      if (id === null) storage?.setItem(ticketKey, '');
      else storage?.setItem(ticketKey, JSON.stringify({ id, secret: ticketSecret }));
    } catch {
      // Storage may be blocked; the conversation simply does not survive a reload.
    }
  };

  try {
    const stored = storage?.getItem(ticketKey);
    const parsed: unknown = stored ? JSON.parse(stored) : null;
    if (typeof parsed === 'object' && parsed !== null) {
      const { id, secret } = parsed as { id?: unknown; secret?: unknown };
      if (typeof id === 'string' && /^[\w-]{8,80}$/.test(id)) {
        ticketSecret = typeof secret === 'string' && secret !== '' ? secret : null;
        state = { ...state, ticket: { id, status: 'open' } };
        restoring = true;
      }
    }
  } catch {
    // An unreadable entry is no entry.
  }

  const set = (patch: Partial<SupportState>): void => {
    if (destroyed) return;
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  /** The visitor's session token, or `null` for signed-out support. A throwing host means signed out. */
  const readToken = async (): Promise<string | null> => {
    try {
      const value = await config.getAuthToken?.();
      token = typeof value === 'string' && value !== '' ? value : null;
    } catch {
      token = null;
    }
    if ((token !== null) !== state.signedIn) set({ signedIn: token !== null });
    return token;
  };

  const forgetTicket = (): void => {
    clearTimeout(pollTimer);
    pollTimer = undefined;
    ticketSecret = null;
    ticketCursor = null;
    seen.clear();
    restoring = false;
    saveTicket(null);
  };

  const fromServer = (m: {
    id: string;
    senderType: 'customer' | 'ai' | 'staff';
    senderName: string | null;
    body: string;
  }): SupportMessage => ({
    id: `s${m.id}`,
    role: m.senderType === 'customer' ? 'user' : m.senderType === 'ai' ? 'assistant' : 'staff',
    ...(m.senderType === 'staff' && m.senderName ? { author: m.senderName } : {}),
    content: m.body,
  });

  /**
   * Reads what the team wrote. The first read of a restored request replaces the local greeting with
   * the whole conversation; a request opened in this tab only listens from the end, because the tab
   * already shows everything before. A refusal (404) means the request is not this person's any more.
   */
  const syncTicket = async (): Promise<void> => {
    const ticket = state.ticket;
    if (ticket === null || syncing || destroyed) return;
    syncing = true;
    try {
      const current = await readToken();
      let after = ticketCursor ?? (restoring ? null : 'latest');
      const fetched: SupportMessage[] = [];
      let status = ticket.status;
      for (let page = 0; page < 20; page += 1) {
        const result = await readTicket(
          config,
          current,
          { id: ticket.id, secret: ticketSecret },
          after,
          fetcher,
        );
        status = result.status;
        for (const message of result.messages) {
          if (seen.has(message.id)) continue;
          seen.add(message.id);
          fetched.push(fromServer(message));
        }
        ticketCursor = result.nextCursor ?? ticketCursor;
        after = result.nextCursor;
        if (!result.hasMore || after === null) break;
      }
      if (state.ticket?.id !== ticket.id) return;
      const replace = restoring;
      restoring = false;
      const arrived = fetched.filter((m) => m.role === 'staff').length;
      set({
        ticket: { id: ticket.id, status },
        ...(replace
          ? { messages: [opening(), ...fetched] }
          : fetched.length > 0
            ? { messages: [...state.messages, ...fetched] }
            : {}),
        ...(!state.isOpen && arrived > 0 ? { unread: state.unread + arrived } : {}),
      });
    } catch (error) {
      if (error instanceof SupportRequestError && error.status === 404) {
        forgetTicket();
        set({ ticket: null });
        return;
      }
      // Offline or a hiccup: the next tick asks again.
    } finally {
      syncing = false;
    }
    schedulePoll();
  };

  const schedulePoll = (): void => {
    clearTimeout(pollTimer);
    pollTimer = undefined;
    const ticket = state.ticket;
    if (destroyed || ticket === null || ticket.status === 'closed') return;
    pollTimer = setTimeout(() => void syncTicket(), state.isOpen ? 15_000 : 60_000);
  };

  const adoptTicket = (id: string, secret: string | null, restored = false): void => {
    clearTimeout(pollTimer);
    ticketSecret = secret;
    ticketCursor = null;
    seen.clear();
    restoring = restored;
    saveTicket(id);
    set({ ticket: { id, status: 'open' } });
    void syncTicket();
  };

  const loadIdentity = (): Promise<void> => {
    if (identityLoading !== undefined) return identityLoading;
    if (state.identity !== null || identityTries >= 2 || destroyed) return Promise.resolve();
    identityTries += 1;
    identityLoading = fetchIdentity(config, fetcher, AbortSignal.timeout?.(IDENTITY_TIMEOUT_MS))
      .then(
        (identity) => set({ identity }),
        () => {
          // The widget works without it: a generic name, and the server decides about the human check.
        },
      )
      .finally(() => {
        identityLoading = undefined;
      });
    return identityLoading;
  };

  /** Passes the human check and trades it for a session (`POST /support/session`). */
  const verify = async (signal: AbortSignal | undefined): Promise<string> => {
    const siteKey = state.identity?.siteKey;
    if (!siteKey) throw unavailable();
    set({ checking: true });
    try {
      const turnstileToken = await (deps.verify ?? defaultVerify)({
        siteKey,
        host: challengeHost,
        locale: config.locale,
        ...(signal ? { signal } : {}),
      }).catch(() => Promise.reject(unavailable()));
      const created = await createSession(
        config,
        { sessionId: state.sessionId, turnstileToken },
        fetcher,
        signal,
      ).catch((error: unknown) =>
        Promise.reject(
          ['verification_failed', 'verification_unavailable'].includes(codeOf(error) ?? '')
            ? unavailable()
            : error,
        ),
      );
      session = created;
      return created;
    } finally {
      set({ checking: false });
    }
  };

  /**
   * Runs a request for a signed-out visitor with their session. The server's answer decides whether
   * one is needed: a session is asked for (the check runs) when the identity says so, and when the
   * server answers 401 `session_required` (missing or expired) the check runs again and the request
   * is retried once. While the identity is unknown the first request simply goes without.
   * `checkFirst: false` (the form for a person) never starts a check on its own: it must work when
   * the check cannot.
   */
  const withSession = async <T>(
    current: string | null,
    signal: AbortSignal | undefined,
    checkFirst: boolean,
    run: (session: string | null) => Promise<T>,
  ): Promise<T> => {
    if (current !== null) return run(null);
    const sessionFor = async (force: boolean): Promise<string | null> => {
      if (force) await loadIdentity();
      const { identity } = state;
      if (identity === null && force) throw unavailable();
      if (identity === null || (!force && session !== null)) return session;
      if (identity.siteKey === null) throw unavailable();
      return verify(signal);
    };
    try {
      return await run(checkFirst ? await sessionFor(false) : session);
    } catch (error) {
      if (codeOf(error) !== 'session_required' || signal?.aborted) throw error;
      session = null;
      return run(await sessionFor(true));
    }
  };

  const wire = (): WireMessage[] =>
    state.messages
      .filter((m): m is SupportMessage & { role: 'user' | 'assistant' } => m.role !== 'staff')
      .filter((m) => m.kind !== 'opening' && m.content !== '')
      .map((m) => ({ role: m.role, content: m.content }));

  const refreshApprovals = async (): Promise<void> => {
    const conversationId = state.conversationId;
    if (token === null || conversationId === undefined) {
      if (state.approvals.length > 0 && token === null) set({ approvals: [] });
      return;
    }
    try {
      const approvals = await listApprovals(config, token, conversationId, fetcher);
      if (state.conversationId === conversationId) set({ approvals });
    } catch {
      // Cards are an addition to the answer; failing to list them must not fail the turn.
    }
  };

  /** A signed-in person with an open request and no conversation on screen is taken back to it. */
  const findOwnTicket = async (current: string | null): Promise<void> => {
    if (current === null || state.ticket !== null) return;
    if (!state.messages.every((m) => m.kind === 'opening')) return;
    try {
      const [latest] = await listOwnTickets(config, current, fetcher);
      if (latest && state.ticket === null && state.messages.every((m) => m.kind === 'opening')) {
        adoptTicket(latest.id, null, true);
      }
    } catch {
      // Finding an old request is a convenience; the assistant is still here.
    }
  };

  /** What the visitor writes after a handoff goes to the team. */
  const sendToTicket = async (content: string): Promise<void> => {
    const ticket = state.ticket;
    if (ticket === null) return;
    const id = nextId();
    set({ draft: '', error: null, messages: [...state.messages, { id, role: 'user', content }] });
    try {
      const current = await readToken();
      const written = await writeTicket(
        config,
        current,
        { id: ticket.id, secret: ticketSecret },
        content,
        randomId(),
        fetcher,
      );
      seen.add(written.id);
      if (state.ticket?.id === ticket.id)
        set({ ticket: { id: ticket.id, status: written.status } });
      schedulePoll();
    } catch (error) {
      const closed = error instanceof SupportRequestError && error.status === 409;
      // The words go back to the composer: a message that did not reach the team is not lost.
      set({
        messages: state.messages.filter((m) => m.id !== id),
        draft: content,
        draftVersion: state.draftVersion + 1,
        ...(closed
          ? { ticket: { id: ticket.id, status: 'closed' as const }, error: null }
          : { error: 'ticket' as const }),
      });
    }
  };

  const runTurn = async (): Promise<void> => {
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    const assistantId = nextId();
    set({
      turn: 'streaming',
      error: null,
      messages: [...state.messages, { id: assistantId, role: 'assistant', content: '' }],
    });

    const append = (delta: string): void =>
      set({
        messages: state.messages.map((m) =>
          m.id === assistantId ? { ...m, content: m.content + delta } : m,
        ),
      });

    try {
      const current = await readToken();
      if (controller.signal.aborted) return;
      await withSession(current, controller.signal, true, (visitor) =>
        streamChat(
          config,
          current,
          {
            messages: wire(),
            sessionId: state.sessionId,
            ...(state.conversationId ? { conversationId: state.conversationId } : {}),
            session: visitor,
            signal: controller.signal,
            onText: append,
            onConversation: (conversationId) => set({ conversationId }),
            onTicket: ({ ticketId, ticketToken }) => adoptTicket(ticketId, ticketToken),
          },
          fetcher,
        ),
      );
      if (controller.signal.aborted) return;
      set({ turn: 'idle', ...(state.isOpen ? {} : { unread: state.unread + 1 }) });
      await refreshApprovals();
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = codeOf(error);
      const kind =
        code === 'unavailable' || code === 'support_budget_exhausted' || code === 'support_busy'
          ? 'unavailable'
          : error instanceof SupportRequestError && error.kind === 'network'
            ? 'network'
            : 'generic';
      // An answer that produced nothing leaves no empty bubble behind; a partial one stays.
      set({
        turn: 'idle',
        error: kind,
        messages: state.messages.filter((m) => m.id !== assistantId || m.content !== ''),
        // Chat cannot answer: the visitor's words, and a person, are one form away.
        ...(kind === 'unavailable'
          ? { handoff: { visible: true, status: 'idle' as const, error: null } }
          : {}),
      });
    } finally {
      if (inflight === controller) inflight = undefined;
    }
  };

  const fresh = (patch: Partial<SupportState> = {}): void => {
    inflight?.abort();
    inflight = undefined;
    forgetTicket();
    set({
      ticket: null,
      turn: 'idle',
      error: null,
      messages: [opening()],
      conversationId: undefined,
      approvals: [],
      handoff: { visible: false, status: 'idle', error: null },
      ...patch,
    });
  };

  const api: SupportController = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getConfig: () => config,
    loadIdentity,
    setChallengeHost(host) {
      challengeHost = host;
    },
    setConfig(next) {
      const shown = (c: NormalizedSupportConfig): string =>
        JSON.stringify([c.locale, c.branding, c.onRequestSignIn !== undefined]);
      const changed = shown(config) !== shown(next);
      config = next;
      // Only what is drawn wakes the views; a host that re-renders with the same settings is quiet.
      if (changed) set({});
    },
    open() {
      if (state.isOpen) return;
      set({ isOpen: true, hasOpened: true, unread: 0 });
      void loadIdentity();
      void readToken().then(async (current) => {
        await refreshApprovals();
        await findOwnTicket(current);
      });
      if (state.ticket !== null) void syncTicket();
    },
    close() {
      if (state.isOpen) set({ isOpen: false });
    },
    toggle() {
      if (state.isOpen) api.close();
      else api.open();
    },
    startConversation(draft) {
      const text = typeof draft === 'string' ? draft.slice(0, 4000) : '';
      const untouched = state.ticket === null && state.messages.every((m) => m.kind === 'opening');
      if (!untouched) fresh();
      set({ draft: text, draftVersion: state.draftVersion + 1 });
      api.open();
    },
    async send(text) {
      const content = text.trim().slice(0, 4000);
      if (content === '' || state.turn === 'streaming') return;
      if (state.ticket !== null) {
        if (state.ticket.status !== 'closed') await sendToTicket(content);
        return;
      }
      set({
        draft: '',
        messages: [...state.messages, { id: nextId(), role: 'user', content }],
      });
      await runTurn();
    },
    async retry() {
      // A message to the team that did not go is back in the composer; only the assistant is asked again.
      if (state.turn === 'streaming' || state.error === null || state.ticket !== null) return;
      if (!state.messages.some((m) => m.role === 'user')) return;
      await runTurn();
    },
    openHandoff() {
      set({ handoff: { visible: true, status: 'idle', error: null } });
    },
    closeHandoff() {
      set({ handoff: { ...state.handoff, visible: false } });
    },
    async requestHandoff(input = {}) {
      if (state.handoff.status === 'sending') return;
      const current = await readToken();
      const email = input.email?.trim();
      // A signed-out visitor has no account to answer to: the email is how the team replies.
      if (current === null && (email === undefined || !isValidEmail(email))) {
        set({ handoff: { visible: true, status: 'error', error: 'email' } });
        return;
      }
      set({ handoff: { visible: true, status: 'sending', error: null } });
      try {
        const result = await withSession(current, undefined, false, (visitor) =>
          requestHandoff(
            config,
            current,
            {
              sessionId: state.sessionId,
              ...(state.conversationId ? { conversationId: state.conversationId } : {}),
              ...(email ? { email } : {}),
              ...(input.reason ? { reason: input.reason } : {}),
              transcript: wire(),
              session: visitor,
            },
            fetcher,
          ),
        );
        const conversationId = result.conversationId ?? state.conversationId;
        set({
          handoff: { visible: true, status: 'sent', error: null },
          ...(conversationId ? { conversationId } : {}),
        });
        if (result.ticketId) adoptTicket(result.ticketId, result.ticketToken ?? null);
        try {
          config.onHandoff?.({
            ...(conversationId ? { conversationId } : {}),
            ...(input.reason ? { reason: input.reason } : {}),
          });
        } catch {
          // A host callback that throws does not undo a request that was accepted.
        }
      } catch {
        set({ handoff: { visible: true, status: 'error', error: 'generic' } });
      }
    },
    async decideApproval(id, decision) {
      const current = await readToken();
      if (current === null) return;
      const mark = (patch: Partial<SupportApproval>): void =>
        set({ approvals: state.approvals.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
      mark({ deciding: true });
      try {
        await decideApproval(config, current, id, decision, fetcher);
      } catch {
        // The decision did not land: the list below says where the draft really stands.
      }
      mark({ deciding: false });
      await refreshApprovals();
    },
    stop() {
      inflight?.abort();
      inflight = undefined;
      if (state.turn === 'streaming') set({ turn: 'idle' });
    },
    destroy() {
      destroyed = true;
      clearTimeout(pollTimer);
      inflight?.abort();
      inflight = undefined;
      listeners.clear();
    },
  };
  return api;
}
