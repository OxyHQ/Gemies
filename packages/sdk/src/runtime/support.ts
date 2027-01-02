import type { ReactNode } from 'react';

/**
 * How a visitor with no Oxy account is let in: a short-lived token the HOST obtained (Oxy's website
 * runs the challenge and calls `POST /support/session`), sent instead of an Oxy session.
 */
export interface GemieSupportCredential {
  /**
   * The token every request is sent with (`Authorization: Bearer`), asked for each one so it is
   * never stale. It may stay pending while the host obtains it; `null` means there is none.
   */
  getAccessToken: () => Promise<string | null>;
  /** Headers sent beside the token on every request, e.g. `{ 'X-Support-Tenant': 'oxy' }`. */
  extraHeaders?: Readonly<Record<string, string>>;
  /**
   * The token is missing or the server refused it as over (401 `support_session_required`): obtain
   * a new one. Called once for requests refused together. A new token is a new visitor with no
   * history, so what was being read is read again with it, and words sent to the last visitor's
   * conversation start a new one.
   */
  onSessionExpired?: () => void | Promise<void>;
}

/** A ticket the gemie opened for a person during the conversation (`alia.handoff`). */
export interface GemieSupportHandoff {
  ticketId: string;
  /** A visitor's only way back into the ticket, told once: keep it. `null` for a signed-in person. */
  ticketToken: string | null;
  conversationId: string | undefined;
}

/**
 * "Talk to a person" was pressed. But for `agentId` its fields are the ones of `POST /support/handoff`
 * as the API names them, which the host calls: without the visitor's token, and with the `tenantId`,
 * `sessionId` and (signed out) `email` that only it knows.
 */
export interface GemieSupportHumanRequest {
  agentId: string;
  conversationId: string | undefined;
  /** The language the chat is in, a BCP 47 tag. */
  locale: string;
  /** The version of the AI notice the person was shown. */
  aiNoticeVersion: string;
  /** What was said, oldest first: the last 30 messages, as text. */
  transcript: { role: 'user' | 'assistant'; content: string }[];
}

/**
 * The chat as a support desk: locked to one gemie, and with nothing but the conversation. Set it on
 * `GemieChatSheet`, or on a `GemieRuntimeProvider` around any other chat of this package.
 *
 * It is the option that restricts the chat, never the gemie's id: no realtime socket, voice,
 * dictation, attachments, models, reactions, votes, sharing or other gemies. The same shape serves
 * a signed-in person (no `credential`: their own Oxy session) and a visitor (`credential`).
 */
export interface GemieSupport {
  /** The one gemie this chat talks to. Any other `agent` is ignored. */
  agentId: string;
  /**
   * Its name, until its profile is read. Required because the notice that it is an AI names it, and
   * that notice may not wait for, or fail with, a request.
   */
  name: string;
  /** A visitor's way in. Omitted, the chat uses the signed-in person's Oxy session. */
  credential?: GemieSupportCredential;
  /**
   * Drawn under the AI notice: how else to reach a human (`support@oxy.so`). It stands out when a
   * limit answers instead of the gemie.
   */
  footer?: ReactNode;
  /**
   * Words put in the composer, never sent: what the person already wrote in the host's own box. Read
   * each time the chat opens on a new conversation, and only into an empty composer, so what they
   * left there wins. Drop it once used, or the next opening offers it again.
   */
  draft?: string;
  /**
   * "Talk to a person", always offered beside the notice, was pressed: show the host's own form.
   * Omitted, pressing it makes the `footer` stand out.
   */
  onRequestHuman?: (request: GemieSupportHumanRequest) => void;
  /** The gemie opened a ticket for a person. */
  onHandoff?: (handoff: GemieSupportHandoff) => void;
}

/** What the chat reads of it. The credential is not here: only the session layer holds it. */
export type GemieSupportProfile = Omit<GemieSupport, 'credential'>;
