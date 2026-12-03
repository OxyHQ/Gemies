import type { MessagePlan, ResearchProgress } from '../types';

/**
 * The canonical tool invocation: streaming, the conversation hooks and the
 * thread UI all read this one shape.
 */
export interface ToolInvocation {
  toolCallId: string;
  toolName: string;
  state: 'partial-call' | 'call' | 'result';
  args?: Record<string, unknown>;
  // Tool output is dynamically shaped per tool and consumed structurally
  // (e.g. `result.results`, `result.url`) by the thread UI; typing it more
  // narrowly would require validating every tool's output shape.
  // biome-ignore lint/suspicious/noExplicitAny: structural per-tool output, see above
  result?: any;
}

/** What a message carries to the model: plain text, or multi-part once images are attached. */
export type ChatPoll = {
  type: 'poll';
  question: string;
  options: { id: string; label: string; votes?: number; selected?: boolean }[];
};
export type ChatMessageMedia =
  | ChatPoll
  | { type: 'location'; latitude: number; longitude: number; title?: string; address?: string }
  | { type: 'contact'; name: string; phone?: string; email?: string };

export type MessageContent = string | Array<{ type: string; [key: string]: unknown }>;

export interface MessageReply {
  messageId: string;
  segmentIndex?: number;
  role: 'user' | 'assistant';
  authorName?: string;
  text: string;
}

export interface Message {
  replyTo?: MessageReply;
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: MessageContent;
  /** The emoji the person left on this message, as the server holds them. */
  reactions?: string[];
  /** Server revision of the reaction snapshot; omitted by older servers. */
  reactionRevision?: number;
  /** Extended thinking content (when thinking mode is enabled). */
  thinking?: string;
  toolInvocations?: ToolInvocation[];
  /** Voice fields (optional, only present for voice-originated messages). */
  source?: 'text' | 'voice';
  /** Speaker identity in voice mode. */
  speaker?: 'primary';
  /**
   * The turn is being streamed into this message right now.
   *
   * Set by `useConversationStream` on the assistant placeholder it appends and
   * cleared by it when the stream ends, whichever way it ends; voice sets it
   * on its own rows. Absent on a message read back from the server.
   */
  isStreaming?: boolean;
  /**
   * How the turn that wrote this message ended, once it has: on its own
   * (`completed`), on an error (`failed`), or because the person stopped it
   * (`cancelled`). Stamped by `useConversationStream` alongside clearing
   * `isStreaming`, and absent on a message the server sent.
   */
  turnOutcome?: 'completed' | 'failed' | 'cancelled';
  /**
   * The server does not hold this message yet, so nothing can be addressed to
   * it by id — a vote, a read-aloud clip stored on it.
   *
   * Set on every message of a turn the stream sends (the question, the reply,
   * a delegated agent's answer) and cleared when that turn completes, which is
   * when the server has stored it under these same ids. A turn that failed or
   * was stopped keeps it.
   */
  unsaved?: true;
  /**
   * The gemie that wrote this message: a group member, either gemie of a conversation between
   * gemies (ADR 0042), or the direct agent's proactive/scheduled reply. The conversation's members
   * speak directly to whoever reads it.
   *
   * `character` is the agent's look as the server stores it (JSON), parsed
   * where it is drawn; absent, the default look.
   */
  agentInfo?: {
    id: string;
    name: string;
    character?: unknown;
    handle?: string;
    color?: string;
  };
  /**
   * When the message was written, ISO — what the date separators are derived
   * from, in the reader's own timezone. Absent means the turn has not been
   * persisted yet and carries no stamp of its own.
   */
  createdAt?: string;
  // Streaming UI metadata (deep research, plan preview)
  researchProgress?: ResearchProgress;
  plan?: MessagePlan;
}

export interface Conversation {
  id: string;
  title: string;
  lastMessage?: string;
  source?: string;
  /**
   * The agent this conversation is a stretch of, or none.
   *
   * NULLABLE, not optional-absent: the column is `agent_id text` and the list
   * route sends `c.agentId` straight through, so an ordinary conversation
   * arrives carrying an explicit `null`.
   */
  agentId?: string | null;
  /**
   * The agents of a GROUP conversation, in the order they answer; absent on any other. A group has
   * no lead: every message is answered by each member in turn (`agentId` is `null`).
   */
  memberAgentIds?: string[];
  /**
   * The space this conversation is the ROOM of (ADR 0028), or `null`. Set only on a space's room, a
   * group conversation whose `memberAgentIds` are the space's agents; a client files it under its
   * space instead of among Alia's chats or the group chats.
   */
  spaceId?: string | null;
  /**
   * The thread row this conversation is a stretch of, or `null`. Set on the stretches of Alia's
   * thread (`useGemieThread`): a client files them under the thread, never among her loose chats,
   * though both carry `agentId: null` (Alia).
   */
  threadId?: string | null;
  /** The app the conversation started in, by its slug, or `null` for Alia's own surfaces. */
  app?: string | null;
  /**
   * Messages the person has not seen: what arrived while nobody watched (a gemie writing on its
   * own, a group member answering in the background). The sidebar's badge; zeroed by reading it.
   */
  unreadCount?: number;
  /**
   * `gemies` for a conversation the person's gemies have with each other (ADR 0042): the person
   * reads it and never writes in it. `person` (or absent) for the person's own.
   */
  kind?: 'person' | 'gemies';
  /** The two gemies of a conversation between gemies, as their messages carry them. */
  members?: NonNullable<Message['agentInfo']>[];
  /** ISO 8601, as the API sends it: a conversation is a JSON record (`Conversations`). */
  createdAt: string;
  updatedAt: string;
  /**
   * The messages, once the conversation itself was read (`useConversation`). A row read from a
   * list (`useConversations`) or a realtime event carries none, and leaves any held ones in place.
   */
  messages?: Message[];
}

/** The run a delegated agent started for a turn: its session is `turnId`, in the agent's own room. */
export interface AgentRun {
  turnId: string;
  agentId: string;
}

/** What a chat turn is sent with. */
export interface SendOptions {
  replyTo?: MessageReply;
  /** `null` explicitly withholds MCP tools; omission preserves legacy callers. */
  mcpServerId?: string | null;
  /**
   * The skills chosen for THIS message, by name. Per turn rather than per
   * session; omitted means the person chose none.
   */
  skillNames?: string[];
}

/** A resource an automation acts on or listens to. */
export interface AutomationResource {
  appId: string;
  effectiveAccountId: string;
  resourceType: string;
  resourceId: string;
}

/** What starts a scheduled task. */
export type AutomationTrigger =
  | { type: 'manual' }
  | {
      type: 'event';
      appId: string | null;
      eventType: string | null;
      resource?: AutomationResource | null;
    }
  | { type: 'schedule'; cron: string | null; timezone: string | null };
