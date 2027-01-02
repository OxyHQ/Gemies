import { hexColor, type NormalizedSupportConfig, safeUrl } from './config';
import { createSseReader } from './sse';

export interface WireMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type SupportFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * A request that did not complete: `network` (no answer), `http` (non-2xx) or `stream` (the answer
 * broke off). `code` is the server's own word for why (`{ "error": "session_required" }`, or the
 * `code` of an `alia.error` frame), when it gave one.
 */
export class SupportRequestError extends Error {
  readonly kind: 'network' | 'http' | 'stream';
  readonly status: number | undefined;
  readonly code: string | undefined;

  constructor(
    kind: 'network' | 'http' | 'stream',
    message: string,
    status?: number,
    code?: string,
  ) {
    super(message);
    this.name = 'SupportRequestError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export interface ChatRequest {
  /** What the assistant sees: the conversation so far, oldest first. The local greeting is never in it. */
  messages: WireMessage[];
  sessionId: string;
  conversationId?: string;
  signal?: AbortSignal;
  /** A signed-out visitor's session (`X-Support-Session`). */
  session?: string | null;
  onText(delta: string): void;
  onConversation(conversationId: string): void;
  /** The assistant opened a request for a person; a visitor's `ticketToken` is in this event and nowhere else. */
  onTicket?(ticket: { ticketId: string; ticketToken: string | null }): void;
}

export interface HandoffRequest {
  sessionId: string;
  conversationId?: string;
  email?: string;
  reason?: string;
  transcript: WireMessage[];
  session?: string | null;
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
  ticketToken?: string | null,
  session?: string | null,
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: accept,
    'X-Support-Tenant': config.tenantId,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(ticketToken ? { 'X-Support-Ticket-Token': ticketToken } : {}),
    ...(session ? { 'X-Support-Session': session } : {}),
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

async function send(fetcher: SupportFetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, credentials: 'omit', mode: 'cors' });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') throw error;
    throw new SupportRequestError('network', 'The support service could not be reached');
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const code = isRecord(body) && typeof body.error === 'string' ? body.error : undefined;
    throw new SupportRequestError(
      'http',
      `Support answered ${response.status}`,
      response.status,
      code,
    );
  }
  return response;
}

/** Streams one assistant turn. Resolves when the answer is complete; rejects with a typed error. */
export async function streamChat(
  config: NormalizedSupportConfig,
  token: string | null,
  request: ChatRequest,
  fetcher: SupportFetch,
): Promise<void> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/chat`, {
    method: 'POST',
    headers: buildHeaders(config, token, 'text/event-stream', null, request.session),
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
      const code = (isRecord(parsed.error) ? parsed.error : parsed).code;
      throw new SupportRequestError(
        'stream',
        'The assistant could not finish its answer',
        undefined,
        typeof code === 'string' ? code : undefined,
      );
    }
    if (event === 'alia.conversation') {
      const id = parsed.conversationId ?? parsed.id;
      if (typeof id === 'string' && id !== '') request.onConversation(id);
      return;
    }
    if (event === 'alia.handoff') {
      const ticketId = parsed.ticketId;
      if (typeof ticketId === 'string' && ticketId !== '') {
        const secret = parsed.ticketToken;
        request.onTicket?.({
          ticketId,
          ticketToken: typeof secret === 'string' && secret !== '' ? secret : null,
        });
      }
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

/** The gemie that answers for a tenant, and whether a signed-out visitor must pass a human check first. */
export interface SupportIdentity {
  name?: string;
  avatarUrl?: string;
  accentColor?: string;
  /** The Turnstile site key, or `null`: the server takes no signed-out chat. */
  siteKey: string | null;
}

/** `GET /support/identity`: the name, photo and colour of the gemie, and the human check. */
export async function fetchIdentity(
  config: NormalizedSupportConfig,
  fetcher: SupportFetch,
  signal?: AbortSignal,
): Promise<SupportIdentity> {
  const response = await send(
    fetcher,
    `${config.apiBaseUrl}/support/identity?tenantId=${encodeURIComponent(config.tenantId)}`,
    { method: 'GET', headers: buildHeaders(config, null, 'application/json'), signal },
  );
  const body: unknown = await response.json().catch(() => null);
  const gemie = isRecord(body) && isRecord(body.gemie) ? body.gemie : {};
  const check = isRecord(body) && isRecord(body.verification) ? body.verification : {};
  const name = typeof gemie.name === 'string' ? gemie.name.trim().slice(0, 60) : '';
  const accentColor = hexColor(gemie.accentColor);
  const avatarUrl = typeof gemie.avatarUrl === 'string' ? safeUrl(gemie.avatarUrl) : undefined;
  return {
    ...(name ? { name } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(accentColor ? { accentColor } : {}),
    siteKey:
      check.provider === 'turnstile' && typeof check.siteKey === 'string' ? check.siteKey : null,
  };
}

/** `POST /support/session`: trades a solved human check for a session (`X-Support-Session`). */
export async function createSession(
  config: NormalizedSupportConfig,
  request: { sessionId: string; turnstileToken: string },
  fetcher: SupportFetch,
  signal?: AbortSignal,
): Promise<string> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/session`, {
    method: 'POST',
    headers: buildHeaders(config, null, 'application/json'),
    body: JSON.stringify({
      tenantId: config.tenantId,
      sessionId: request.sessionId,
      locale: config.locale,
      turnstileToken: request.turnstileToken,
    }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  const token = isRecord(body) ? body.token : undefined;
  if (typeof token !== 'string' || token === '') {
    throw new SupportRequestError('http', 'Support answered nonsense');
  }
  return token;
}

export interface HandoffResult {
  conversationId?: string;
  /** The request for a person, and (for a visitor) the secret that gets them back into it. */
  ticketId?: string;
  ticketToken?: string;
}

/** Asks for a person. Resolves with the conversation and ticket the team will open, when the server names them. */
export async function requestHandoff(
  config: NormalizedSupportConfig,
  token: string | null,
  request: HandoffRequest,
  fetcher: SupportFetch,
): Promise<HandoffResult> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/handoff`, {
    method: 'POST',
    headers: buildHeaders(config, token, 'application/json', null, request.session),
    body: JSON.stringify(buildHandoffPayload(config, request)),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body)) return {};
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined;
  const conversationId = text(body.conversationId);
  const ticketId = text(body.ticketId);
  const ticketToken = text(body.ticketToken);
  return {
    ...(conversationId ? { conversationId } : {}),
    ...(ticketId ? { ticketId } : {}),
    ...(ticketToken ? { ticketToken } : {}),
  };
}

export type TicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
const TICKET_STATUSES: readonly string[] = ['open', 'pending', 'resolved', 'closed'];

export interface TicketMessage {
  id: string;
  senderType: 'customer' | 'ai' | 'staff';
  senderName: string | null;
  body: string;
}

export interface TicketPage {
  status: TicketStatus;
  messages: TicketMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

const asStatus = (value: unknown): TicketStatus =>
  typeof value === 'string' && TICKET_STATUSES.includes(value) ? (value as TicketStatus) : 'open';

function readMessage(value: unknown): TicketMessage | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.body !== 'string') {
    return null;
  }
  const type = value.senderType;
  if (type !== 'customer' && type !== 'ai' && type !== 'staff') return null;
  return {
    id: value.id,
    senderType: type,
    senderName: typeof value.senderName === 'string' ? value.senderName.slice(0, 80) : null,
    body: value.body.slice(0, 10_000),
  };
}

/** The customer-visible messages of a request, after a cursor (`'latest'`: none, just the end). */
export async function readTicket(
  config: NormalizedSupportConfig,
  token: string | null,
  ticket: { id: string; secret: string | null },
  after: string | null,
  fetcher: SupportFetch,
): Promise<TicketPage> {
  const query = after ? `?after=${encodeURIComponent(after)}` : '';
  const response = await send(
    fetcher,
    `${config.apiBaseUrl}/support/tickets/${encodeURIComponent(ticket.id)}/messages${query}`,
    { method: 'GET', headers: buildHeaders(config, token, 'application/json', ticket.secret) },
  );
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body)) throw new SupportRequestError('http', 'Support answered nonsense');
  const messages = Array.isArray(body.messages) ? body.messages : [];
  return {
    status: asStatus(isRecord(body.ticket) ? body.ticket.status : undefined),
    messages: messages.map(readMessage).filter((m): m is TicketMessage => m !== null),
    nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null,
    hasMore: body.hasMore === true,
  };
}

/** A follow-up from the customer, on the request the team is handling. */
export async function writeTicket(
  config: NormalizedSupportConfig,
  token: string | null,
  ticket: { id: string; secret: string | null },
  text: string,
  clientRequestId: string,
  fetcher: SupportFetch,
): Promise<{ id: string; status: TicketStatus }> {
  const response = await send(
    fetcher,
    `${config.apiBaseUrl}/support/tickets/${encodeURIComponent(ticket.id)}/messages`,
    {
      method: 'POST',
      headers: buildHeaders(config, token, 'application/json', ticket.secret),
      body: JSON.stringify({ body: text, clientRequestId }),
    },
  );
  const body: unknown = await response.json().catch(() => null);
  const message = isRecord(body) ? readMessage(body.message) : null;
  if (message === null) throw new SupportRequestError('http', 'Support answered nonsense');
  return {
    id: message.id,
    status: asStatus(isRecord(body) && isRecord(body.ticket) ? body.ticket.status : undefined),
  };
}

/** The signed-in person's open requests, newest first: how they find their way back from another device. */
export async function listOwnTickets(
  config: NormalizedSupportConfig,
  token: string,
  fetcher: SupportFetch,
): Promise<{ id: string; status: TicketStatus }[]> {
  const response = await send(fetcher, `${config.apiBaseUrl}/support/tickets`, {
    method: 'GET',
    headers: buildHeaders(config, token, 'application/json'),
  });
  const body: unknown = await response.json().catch(() => null);
  const list = isRecord(body) && Array.isArray(body.tickets) ? body.tickets : [];
  return list.flatMap((item) =>
    isRecord(item) && typeof item.id === 'string'
      ? [{ id: item.id, status: asStatus(item.status) }]
      : [],
  );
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
