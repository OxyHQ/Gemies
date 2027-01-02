import type { LinkableOxy, LinkedRequest } from './api';
import type { GemieSupportCredential } from './support';
import { awaitTurnPreparation } from './turn-preparation';

/** The API's code for "this visitor's session is missing or over" (`middleware/support-principal.ts`). */
const SESSION_REQUIRED = 'support_session_required';
/** This client's own: the conversation belongs to the visitor of an earlier session. */
const CONVERSATION_ENDED = 'support_conversation_ended';

const codeOf = (body: unknown): unknown =>
  (body as { error?: { code?: unknown } | null } | null | undefined)?.error?.code;

/** Whether a 401's body says the visitor's session is missing or over. */
export function isSessionRequiredBody(body: unknown): boolean {
  return codeOf(body) === SESSION_REQUIRED;
}

/** Whether a turn was not sent because its conversation is the last session's: it needs a new one. */
export function isConversationEndedBody(body: unknown): boolean {
  return codeOf(body) === CONVERSATION_ENDED;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const refusal = (status: number, code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** The stored conversation a request is about, or `undefined` for one about none. */
function conversationOf({ url, body }: LinkedRequest): string | undefined {
  const [path = '', query] = url.split('?');
  const named = /^\/v1\/conversations\/([^/]+)/.exec(path)?.[1];
  if (named !== undefined) return named === 'new' ? undefined : named;
  const said =
    new URLSearchParams(query).get('conversationId') ??
    (body === undefined
      ? undefined
      : (parse(body) as { conversationId?: unknown } | undefined)?.conversationId);
  return typeof said === 'string' ? said : undefined;
}

/** The slice of a linked client the chat uses: requests, and the epoch a turn is fenced by. */
export interface SupportClientFactory extends LinkableOxy {
  createLinkedClient(config: { baseURL: string }): ReturnType<LinkableOxy['createLinkedClient']> & {
    client: {
      getSessionEpoch(): number;
      addTokenChangeListener(listener: (token: string | null) => void): () => void;
    };
    getAccessToken(): Promise<string | null>;
  };
}

/**
 * The Oxy client's shape over a visitor's token, so the conversation runtime talks to the API the
 * same way for both. It sends the host's token and headers, and turns an expired session into one
 * `onSessionExpired` and one replay.
 *
 * A token IS a visitor: the next one owns none of the last one's conversations. So a request about a
 * conversation is never sent with another token than the one it was met with; it answers 404
 * (`isConversationEndedBody`), which a turn answers with a new conversation. `onNewVisitor` runs when
 * the token changes.
 *
 * `credentialOf` is read per request. Every client made here shares one renewal, so requests refused
 * together ask the host once.
 */
export function createSupportClientFactory(
  credentialOf: () => GemieSupportCredential,
  onNewVisitor: () => void = () => undefined,
): SupportClientFactory {
  /** The token each conversation was first asked about with. */
  const owners = new Map<string, string>();
  let visitor: string | undefined;
  const meet = (token: string): void => {
    const changed = visitor !== undefined && visitor !== token;
    visitor = token;
    if (changed) onNewVisitor();
  };

  let renewing: Promise<void> | null = null;
  const renew = (): Promise<void> => {
    renewing ??= (async () => {
      await credentialOf().onSessionExpired?.();
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  };

  /** A token other than `refused`, renewing the session when the host has no other. */
  const tokenAfter = async (refused: string | null): Promise<string | null> => {
    const held = await credentialOf().getAccessToken();
    if (held !== null && held !== refused) return held;
    await renew();
    return credentialOf().getAccessToken();
  };

  const fenced = <T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> =>
    signal === undefined ? pending : awaitTurnPreparation(pending, signal);

  const send = (baseURL: string, request: LinkedRequest, token: string): Promise<Response> => {
    const { method, url, body, headers, signal, fetch: streamFetch } = request;
    // The token is for this API alone: a path, never another origin's URL.
    if (!url.startsWith('/') || url.startsWith('//')) {
      throw new Error(`A support request must be a path of the Gemies API, not "${url}"`);
    }
    return (streamFetch ?? fetch)(`${baseURL.replace(/\/+$/, '')}${url}`, {
      method,
      headers: {
        ...headers,
        ...credentialOf().extraHeaders,
        Authorization: `Bearer ${token}`,
      },
      ...(body === undefined ? {} : { body }),
      ...(signal === undefined ? {} : { signal }),
      // The token is the whole authority: no cookie of the API's origin rides along.
      credentials: 'omit',
    });
  };

  const request = async (baseURL: string, config: LinkedRequest): Promise<Response> => {
    const { signal } = config;
    const first = await fenced(
      credentialOf()
        .getAccessToken()
        .then((token) => token ?? tokenAfter(null)),
      signal,
    );
    if (first === null) return refusal(401, SESSION_REQUIRED);
    const conversation = conversationOf(config);
    meet(first);
    if (conversation !== undefined) {
      if ((owners.get(conversation) ?? first) !== first) return refusal(404, CONVERSATION_ENDED);
      owners.set(conversation, first);
    }
    const response = await send(baseURL, config, first);
    if (response.status !== 401) return response;
    const text = await response.text().catch(() => '');
    if (isSessionRequiredBody(parse(text))) {
      const next = await fenced(tokenAfter(first), signal);
      if (next !== null && next !== first) {
        meet(next);
        // Refused before it ran, so sending it again is the first time it runs.
        return conversation === undefined
          ? send(baseURL, config, next)
          : refusal(404, CONVERSATION_ENDED);
      }
    }
    // The body was read to tell one 401 from another; the caller reads its own copy.
    return new Response(text, { status: 401, headers: { 'Content-Type': 'application/json' } });
  };

  return {
    createLinkedClient: ({ baseURL }) => ({
      client: {
        requestAuthenticatedResponse: (config) => request(baseURL, config),
        requestResponse: (config) => request(baseURL, config),
        // An answer being written is read to its end, whatever the token does meanwhile.
        getSessionEpoch: () => 0,
        addTokenChangeListener: () => () => undefined,
      },
      getAccessToken: () => credentialOf().getAccessToken(),
      dispose: () => undefined,
    }),
  };
}
