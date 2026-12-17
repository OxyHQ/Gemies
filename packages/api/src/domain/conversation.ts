/**
 * Closed value sets and stored shapes for `conversation`.
 *
 * These live OUTSIDE `models/` because the drizzle schema renders its CHECK
 * constraints from these exact tuples — so the Postgres schema depends on them
 * at runtime.
 *
 * The stored shapes live here too. `db/schema/chat.ts` holds `content` and
 * `tool_invocations` as `jsonb`, which enforces nothing, so the only statement of what those columns hold is this file plus the
 * whitelist in `routes/conversations.ts` that admits them.
 */

/**
 * Who said a message of a conversation: its person, or its gemie. Nothing else is a message of a
 * conversation, and `messages_role_check` holds the table to it. A system message is the prompt of
 * a turn (a channel's, an embedding app's context): the saver stored it once, as the first message
 * of a gemie bot's Telegram chat, and every client was served it (2026-11-14; migration 0172 removed
 * those rows, 0173 narrowed the check).
 */
export const MESSAGE_ROLES = ['user', 'assistant'] as const;

/** The longest title a person can give a conversation (`PATCH /conversations/:id { title }`). */
export const CONVERSATION_TITLE_MAX = 200;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export interface MessageReply {
  messageId: string;
  segmentIndex?: number;
  role: 'user' | 'assistant';
  authorName?: string;
  text: string;
}

/** Whether a role is one a conversation's message has. */
export function isMessageRole(role: unknown): role is MessageRole {
  return (MESSAGE_ROLES as readonly unknown[]).includes(role);
}
export const MESSAGE_VOTES = ['up', 'down'] as const;
export type MessageVote = (typeof MESSAGE_VOTES)[number];
/**
 * Where a conversation came from.
 *
 * Every channel `lib/channels/index.ts` registers writes its own id here from
 * `routes/webhooks.ts`, and `conversations_source_check` checks it: a channel
 * missing from the tuple would fail every upsert of its messages, silently. Signal
 * was a channel until ADR 0035 removed it (0142 narrowed the constraint).
 */
export const CONVERSATION_SOURCES = [
  'app',
  'telegram',
  'api',
  'web',
  'discord',
  'whatsapp',
  'slack',
] as const;
export type ConversationSource = (typeof CONVERSATION_SOURCES)[number];

/**
 * The Oxy app a conversation started in (`conversations.origin_app`), as the
 * embedding app names itself: its slug, the same name its host tools carry
 * (`host.app`, `docs/agent-embedding.md` §2 and §6). `null` is Alia's own
 * surfaces — the Alia app, the API, the channels.
 *
 * ## A listing label, never authority
 *
 * The value is the embedding client's own declaration, not the verified app
 * assertion (`lib/app-surface.ts`). That is deliberate:
 *
 *  - It only narrows the person's OWN list (`GET /v1/conversations?app=`). A
 *    client that mislabels a conversation mislabels it for the one person who
 *    could already read, rename and delete it; nothing anybody else can see or
 *    do depends on it. No reach, gate, tool or bill reads it, and none may.
 *  - The assertion names an Oxy application id, not the slug apps list by, and
 *    a native build proves itself only once its platform attestation is
 *    configured: a label that existed only where an assertion verified would
 *    leave the same app's conversations unlabelled on its phones.
 *
 * Confinement and every other access decision keep reading the assertion,
 * which is the one thing that proves an app (ADR 0021).
 */
export const ORIGIN_APP_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The slug when `value` is one, else `undefined`. */
export function originAppOf(value: unknown): string | undefined {
  return typeof value === 'string' && ORIGIN_APP_PATTERN.test(value) ? value : undefined;
}

/**
 * The AI SDK's tool-call lifecycle.
 *
 * `tool_invocations` is `jsonb` and cannot carry a check, so the enforcement
 * lives at the one place a client can supply the value:
 * `routes/conversations.ts` normalises `POST /conversations` bodies against this
 * tuple. Every other writer produces it server-side in `lib/chat/stream-runner.ts`.
 */
export const TOOL_INVOCATION_STATES = ['partial-call', 'call', 'result'] as const;

/**
 * One tool call attached to a message.
 *
 * `state` is `string` rather than {@link ToolInvocationState} because this is
 * also the READ type: the column is `jsonb` with no constraint, so what comes
 * back is whatever was written, including by a writer that predates the
 * normalisation. `args` and `result` are untyped — every tool has its own
 * shape and nothing queries inside them.
 */
export interface ToolInvocation {
  toolCallId: string;
  toolName: string;
  state: string;
  args?: unknown;
  result?: unknown;
}

/** A complete generation saved before channel credit settlement. */
export interface GeneratedAgentTurn {
  response: string;
  tokensUsed: number;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  modelId: string;
  canvas?: ToolInvocation[];
}

/**
 * The agent that produced a message, when one did.
 *
 * A fixed sub-document this service composes itself, which is why
 * `db/schema/chat.ts` flattens it onto four columns rather than storing it as
 * `jsonb`.
 *
 * `color` is the gemie's colour, its Oxy account's (`lib/agent-identity.ts`), and `character` is
 * painted in it: the character carries no colour of its own. It is nullable for the reason that
 * field is — an account that failed to resolve and an Oxy that does not serve one are the same
 * answer to a client.
 */
export interface AgentInfo {
  id: string;
  name: string;
  color: string | null;
  /**
   * The agent's look when it said this, a Bloom avatar character stored as the JSON object it is
   * (`AvatarCharacter` in `@oxy.so/contracts`); null when the agent is gone. Opaque here: a domain
   * module imports nothing, and this one only carries it.
   */
  character: object | null;
  handle: string;
}

/** One element of a multi-part message body. The shape is the AI SDK's. */
export interface MessageContentPart {
  type: string;
  [key: string]: unknown;
}

/**
 * Why a gemie's own message carries no words: a run the person asked for (a scheduled reply, a
 * task) that ended without an answer. Stored as one `failure` part, `{ type: 'failure', code }`,
 * which the app draws in the reader's language like a failed turn (`@gemies/sdk` `ThreadRow`),
 * and never as the run's own status line ("Token budget exhausted…", delivered to a person on
 * 2026-11-14).
 */
export const MESSAGE_FAILURE_CODES = ['task_unfinished'] as const;
export type MessageFailureCode = (typeof MESSAGE_FAILURE_CODES)[number];

export interface MessageFailurePart {
  type: 'failure';
  code: MessageFailureCode;
}

/** The failure a message is, when it is one. */
export function messageFailureOf(content: unknown): MessageFailurePart | null {
  if (!Array.isArray(content)) return null;
  const part = content.find(
    (entry): entry is MessageFailurePart =>
      entry !== null &&
      typeof entry === 'object' &&
      (entry as { type?: unknown }).type === 'failure' &&
      (MESSAGE_FAILURE_CODES as readonly unknown[]).includes((entry as { code?: unknown }).code),
  );
  return part ?? null;
}

/**
 * A message body: plain text, or the ordered parts array the AI SDK sends.
 *
 * Genuinely polymorphic, which is the `jsonb` test — the format belongs to
 * somebody else. `db/__tests__/chat.pgdb.test.ts` asserts both JSON types reach
 * the column.
 */
export type MessageContent = string | MessageContentPart[];

/**
 * The client-message-id prefix of a message an agent wrote on its own — a
 * result it delivered, a check-in it chose to send — rather than one the
 * person's client sent or streamed.
 *
 * It is the only mark such a row carries (`messages` has no metadata column),
 * and it matters because the saver otherwise makes storage converge on the
 * client's copy of the conversation: a client that had not yet seen the
 * agent's message would delete it with its next turn.
 */
export const AGENT_OUTREACH_MESSAGE_ID_PREFIX = 'agent-push-';

export function isAgentOutreachMessageId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(AGENT_OUTREACH_MESSAGE_ID_PREFIX);
}

/**
 * The client-message-id prefix of a reply a GROUP ROOM stored (`lib/chat/room`, ADR 0025). Those
 * replies are written by a worker, often after the request that started them has ended, so the
 * client cannot have seen them when it sends its next turn. Like an outreach message they carry a
 * mark so the saver keeps them instead of converging storage on the client's older copy.
 */
export const GROUP_REPLY_MESSAGE_ID_PREFIX = 'group-reply-';

/** Whether a stored message was written by someone other than the sending client (outreach or room). */
export function isAgentWrittenMessageId(id: string | null | undefined): boolean {
  return (
    isAgentOutreachMessageId(id) ||
    (typeof id === 'string' && id.startsWith(GROUP_REPLY_MESSAGE_ID_PREFIX))
  );
}

/**
 * The id a channel turn's reply is stored under: its message's, marked. A channel keeps the person's
 * message the moment it arrives (`telegram:<chat>:<message>`), so whether that message was answered
 * is whether this id is stored — never what the conversation happens to end with, since the next
 * message may already have arrived after it. Too long to store, it is none, and the reply is named
 * by position.
 */
export function channelReplyMessageId(messageId: string): string | undefined {
  return usableMessageId(`reply:${messageId}`);
}

/**
 * The longest message id this service stores. The speech route caps the
 * `messageId` it looks up at the same length, so a longer one could be stored
 * and then never addressed.
 */
const MAX_MESSAGE_ID_LENGTH = 128;

/** A client-sent message id worth keeping: a non-empty string of bounded length. */
export function usableMessageId(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_MESSAGE_ID_LENGTH
    ? value
    : undefined;
}
