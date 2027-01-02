import type { NormalizedSupportConfig } from './config';
import { createSseReader } from './sse';

export interface WireMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type SupportFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A request that did not complete: `network` (no answer), `http` (non-2xx) or `stream` (the answer broke off). */
export class SupportRequestError extends Error {
  readonly kind: 'network' | 'http' | 'stream';
  readonly status: number | undefined;

  constructor(kind: 'network' | 'http' | 'stream', message: string, status?: number) {
    super(message);
    this.name = 'SupportRequestError';
    this.kind = kind;
    this.status = status;
  }
}

export interface ChatRequest {
  /** What the assistant sees: the conversation so far, oldest first. The local greeting is never in it. */
  messages: WireMessage[];
  sessionId: string;
  conversationId?: string;
  signal?: AbortSignal;
  onText(delta: string): void;
  onConversation(conversationId: string): void;
}

export interface HandoffRequest {
  sessionId: string;
  conversationId?: string;
  email?: string;
  reason?: string;
  transcript: WireMessage[];
}

export interface ApprovalField {
  name: string;
  label: string;
  value: string;
}

export interface ActionApproval {
  id: string;
  conversationId?: string;
  preview: { title: string; action?: string; fields: ApprovalField[] };
  status: 'pending' | 'approved' | 'executing' | 'executed' | 'failed' | 'rejected' | 'expired';
  expiresAt?: string;
}

/**
 * The headers of every request. `X-Support-Tenant` names the product whose support this is, so one
 * backend serves many tenants; the bearer token is the signed-in person's own Oxy session, and a
 * signed-out visitor sends none. Cookies are never sent: this widget runs on third-party pages.
 */
export function buildHeaders(
  config: NormalizedSupportConfig,
  token: string | null,
  accept: string,
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: accept,
    'X-Support-Tenant': config.tenantId,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** The body of `POST /support/chat`. */
export function buildChatPayload(config: NormalizedSupportConfig, request: ChatRequest) {
  return {
    tenantId: config.tenantId,
    locale: config.locale,
    aiNoticeVersion: config.aiNoticeVersion,
    messages: request.messages,
    ...(config.clientContext ? { clientContext: config.clientContext } : {}),
    sessionId: request.sessionId,
    ...(request.conversationId ? { conversationId: request.conversationId } : {}),
  };
}

/** The body of `POST /support/handoff`. */
export function buildHandoffPayload(config: NormalizedSupportConfig, request: HandoffRequest) {
  return {
    tenantId: config.tenantId,
    locale: config.locale,
    aiNoticeVersion: config.aiNoticeVersion,
    ...(config.clientContext ? { clientContext: config.clientContext } : {}),
    sessionId: request.sessionId,
    ...(request.conversationId ? { conversationId: request.conversationId } : {}),
    ...(request.email ? { email: request.email } : {}),
    ...(request.reason ? { reason: request.reason } : {}),
    transcript: request.transcript.slice(-30),
  };
}

async function send(fetcher: SupportFetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, credentials: 'omit', mode: 'cors' });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') throw error;
    throw new SupportRequestError('network', 'The support service could not be reached');
  }
  if (!response.ok) {
    throw new SupportRequestError('http', `Support answered ${response.status}`, response.status);
  }
  return response;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Streams one assistant turn. Resolves when the answer is complete; rejects with a typed error. */
export async function streamChat(
  config: NormalizedSupportConfig,
  token: string | null,
  request: ChatRequest,
  fetcher: SupportFetch,
): Promise<void> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/chat`, {
    method: 'POST',
    headers: buildHeaders(config, token, 'text/event-stream'),
    body: JSON.stringify(buildChatPayload(config, request)),
    ...(request.signal ? { signal: request.signal } : {}),
  });
  if (response.body === null) throw new SupportRequestError('stream', 'The answer had no body');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const frames = createSseReader();
  let done = false;

  const handle = (event: string, data: string): void => {
    if (data === '[DONE]') {
      done = true;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    if (event === 'alia.error' || isRecord(parsed.error)) {
      throw new SupportRequestError('stream', 'The assistant could not finish its answer');
    }
    if (event === 'alia.conversation') {
      const id = parsed.conversationId ?? parsed.id;
      if (typeof id === 'string' && id !== '') request.onConversation(id);
      return;
    }
    if (event !== '' && event !== 'message') return;
    const choices = parsed.choices;
    const first = Array.isArray(choices) ? choices[0] : undefined;
    const delta = isRecord(first) && isRecord(first.delta) ? first.delta.content : undefined;
    if (typeof delta === 'string' && delta !== '') request.onText(delta);
  };

  try {
    while (!done) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      for (const frame of frames.push(decoder.decode(value, { stream: true }))) {
        handle(frame.event, frame.data);
        if (done) break;
      }
    }
  } catch (error) {
    if (
      error instanceof SupportRequestError ||
      (error as { name?: string })?.name === 'AbortError'
    ) {
      throw error;
    }
    throw new SupportRequestError('stream', 'The answer broke off');
  } finally {
    // Release the socket whether the answer ended, failed or was abandoned.
    reader.cancel().catch(() => undefined);
  }
  // A stream that closes without `[DONE]` is a dropped connection, not a finished answer.
  if (!done) throw new SupportRequestError('stream', 'The answer broke off');
}

/** Asks for a person. Resolves with the conversation the team will open, when the server names one. */
export async function requestHandoff(
  config: NormalizedSupportConfig,
  token: string | null,
  request: HandoffRequest,
  fetcher: SupportFetch,
): Promise<{ conversationId?: string }> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/handoff`, {
    method: 'POST',
    headers: buildHeaders(config, token, 'application/json'),
    body: JSON.stringify(buildHandoffPayload(config, request)),
  });
  const body: unknown = await response.json().catch(() => null);
  const id = isRecord(body) ? body.conversationId : undefined;
  return typeof id === 'string' && id !== '' ? { conversationId: id } : {};
}

/** The confirm-gated writes the assistant drafted in this conversation (ADR 0044). Signed in only. */
export async function listApprovals(
  config: NormalizedSupportConfig,
  token: string,
  conversationId: string,
  fetcher: SupportFetch,
): Promise<ActionApproval[]> {
  const url = `${config.apiBaseUrl}/v1/action-approvals?conversationId=${encodeURIComponent(conversationId)}`;
  const response = await send(fetcher, url, {
    method: 'GET',
    headers: buildHeaders(config, token, 'application/json'),
  });
  const body: unknown = await response.json().catch(() => null);
  const list = isRecord(body) && Array.isArray(body.approvals) ? body.approvals : [];
  // The API lists newest first; a conversation reads oldest first.
  return list.filter(isApproval).map(sanitizeApproval).reverse();
}

/** Only the text the card shows, bounded: the preview comes from a server, and is drawn as text. */
function sanitizeApproval(approval: ActionApproval): ActionApproval {
  const fields = approval.preview.fields
    .filter(
      (field): field is ApprovalField =>
        isRecord(field) && typeof field.label === 'string' && typeof field.value === 'string',
    )
    .slice(0, 12)
    .map((field) => ({
      name: String(field.name ?? '').slice(0, 60),
      label: field.label.slice(0, 80),
      value: field.value.slice(0, 500),
    }));
  return {
    ...approval,
    preview: { ...approval.preview, title: approval.preview.title.slice(0, 120), fields },
  };
}

export async function decideApproval(
  config: NormalizedSupportConfig,
  token: string,
  id: string,
  decision: 'approve' | 'reject',
  fetcher: SupportFetch,
): Promise<void> {
  await send(
    fetcher,
    `${config.apiBaseUrl}/v1/action-approvals/${encodeURIComponent(id)}/${decision}`,
    {
      method: 'POST',
      headers: buildHeaders(config, token, 'application/json'),
      body: '{}',
    },
  );
}

const STATUSES: readonly string[] = [
  'pending',
  'approved',
  'executing',
  'executed',
  'failed',
  'rejected',
  'expired',
];

function isApproval(value: unknown): value is ActionApproval {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.preview)) return false;
  return (
    typeof value.status === 'string' &&
    STATUSES.includes(value.status) &&
    typeof value.preview.title === 'string' &&
    Array.isArray(value.preview.fields)
  );
}
