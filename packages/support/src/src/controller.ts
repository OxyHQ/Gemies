import {
  type ActionApproval,
  decideApproval,
  listApprovals,
  requestHandoff,
  streamChat,
  type SupportFetch,
  SupportRequestError,
  type WireMessage,
} from './client';
import { isValidEmail, type NormalizedSupportConfig } from './config';

export interface SupportMessage {
  id: string;
  role: 'user' | 'assistant';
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
  error: null | 'network' | 'generic';
  messages: readonly SupportMessage[];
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
}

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

  let state: SupportState = {
    isOpen: false,
    hasOpened: false,
    signedIn: false,
    turn: 'idle',
    error: null,
    messages: [opening()],
    draft: '',
    draftVersion: 0,
    unread: 0,
    handoff: { visible: false, status: 'idle', error: null },
    approvals: [],
    sessionId: loadSessionId(initialConfig.tenantId, storage),
    conversationId: undefined,
  };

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

  const wire = (): WireMessage[] =>
    state.messages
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
      await streamChat(
        config,
        current,
        {
          messages: wire(),
          sessionId: state.sessionId,
          ...(state.conversationId ? { conversationId: state.conversationId } : {}),
          signal: controller.signal,
          onText: append,
          onConversation: (conversationId) => set({ conversationId }),
        },
        fetcher,
      );
      if (controller.signal.aborted) return;
      set({ turn: 'idle', ...(state.isOpen ? {} : { unread: state.unread + 1 }) });
      await refreshApprovals();
    } catch (error) {
      if (controller.signal.aborted) return;
      const kind =
        error instanceof SupportRequestError && error.kind === 'network' ? 'network' : 'generic';
      // An answer that produced nothing leaves no empty bubble behind; a partial one stays.
      set({
        turn: 'idle',
        error: kind,
        messages: state.messages.filter((m) => m.id !== assistantId || m.content !== ''),
      });
    } finally {
      if (inflight === controller) inflight = undefined;
    }
  };

  const fresh = (patch: Partial<SupportState> = {}): void => {
    inflight?.abort();
    inflight = undefined;
    set({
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
      void readToken().then(refreshApprovals);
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
      const untouched = state.messages.every((m) => m.kind === 'opening');
      if (!untouched) fresh();
      set({ draft: text, draftVersion: state.draftVersion + 1 });
      api.open();
    },
    async send(text) {
      const content = text.trim().slice(0, 4000);
      if (content === '' || state.turn === 'streaming') return;
      set({
        draft: '',
        messages: [...state.messages, { id: nextId(), role: 'user', content }],
      });
      await runTurn();
    },
    async retry() {
      if (state.turn === 'streaming' || state.error === null) return;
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
        const result = await requestHandoff(
          config,
          current,
          {
            sessionId: state.sessionId,
            ...(state.conversationId ? { conversationId: state.conversationId } : {}),
            ...(email ? { email } : {}),
            ...(input.reason ? { reason: input.reason } : {}),
            transcript: wire(),
          },
          fetcher,
        );
        const conversationId = result.conversationId ?? state.conversationId;
        set({
          handoff: { visible: true, status: 'sent', error: null },
          ...(conversationId ? { conversationId } : {}),
        });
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
      inflight?.abort();
      inflight = undefined;
      listeners.clear();
    },
  };
  return api;
}
