import { useLayoutEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import type { GemieAttachment } from '../types';
import { releaseAttachments, useComposerDraftStore } from './composer-draft-store';
import { createRandomUuid } from './random-uuid';
import type { ChatMessageMedia, Message, SendOptions } from './types';

export interface OutgoingTurn {
  message: Message;
  text: string;
  attachments: GemieAttachment[];
  options?: SendOptions;
  state: 'waiting' | 'sending' | 'failed';
  prepared?: Message['content'];
  needsConversation?: boolean;
  afterMessageId?: string;
}

type Lanes = ReadonlyMap<string, readonly OutgoingTurn[]>;
export const useGemieOutbox = create<{ lanes: Lanes }>(() => ({ lanes: new Map() }));
export const NO_OUTGOING: readonly OutgoingTurn[] = [];

export function outgoingAddress(
  account: string | null,
  conversation: string | undefined,
  recipient?: string,
  session?: string,
): string {
  return JSON.stringify([account, conversation, recipient, session]);
}

function updateLane(
  key: string,
  update: (lane: readonly OutgoingTurn[]) => readonly OutgoingTurn[],
) {
  useGemieOutbox.setState((state) => {
    const lane = state.lanes.get(key) ?? NO_OUTGOING;
    const next = update(lane);
    if (next === lane) return state;
    const lanes = new Map(state.lanes);
    if (next.length) lanes.set(key, next);
    else lanes.delete(key);
    return { lanes };
  });
}

/** The user can see the original attachment while its upload is waiting for an earlier turn. */
export function enqueueOutgoing(
  key: string,
  text: string,
  attachments: GemieAttachment[] = [],
  options?: SendOptions,
  needsConversation = false,
  media?: ChatMessageMedia,
) {
  if (JSON.parse(key)[0] !== useComposerDraftStore.getState().account) {
    releaseAttachments(attachments);
    return false;
  }
  const content: Message['content'] = media
    ? [media]
    : attachments.length
      ? [
          { type: 'text', text },
          ...attachments.map((file) =>
            file.type === 'image'
              ? { type: 'image_url', image_url: { url: file.uri } }
              : { type: 'file', file: { filename: file.name, mime: file.mimeType } },
          ),
        ]
      : text;
  const turn: OutgoingTurn = {
    text,
    attachments,
    options,
    state: 'waiting',
    needsConversation,
    ...(media && { prepared: content }),
    message: {
      id: createRandomUuid(),
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
      unsaved: true,
      replyTo: options?.replyTo,
    },
  };
  updateLane(key, (lane) => [...lane, turn]);
  return true;
}

/** Only one mounted reader of the same chat may take the head, including during an upload. */
export function claimOutgoing(key: string, turn: OutgoingTurn): boolean {
  let claimed = false;
  updateLane(key, (lane) => {
    if (lane[0] !== turn || turn.state !== 'waiting') return lane;
    claimed = true;
    return [{ ...turn, state: 'sending' }, ...lane.slice(1)];
  });
  return claimed;
}

export function updateOutgoing(key: string, id: string, change: Partial<OutgoingTurn>) {
  updateLane(key, (lane) =>
    lane[0]?.message.id === id ? [{ ...lane[0], ...change }, ...lane.slice(1)] : lane,
  );
}

export function removeOutgoing(key: string, id: string, delivered = true) {
  updateLane(key, (lane) => {
    if (lane[0]?.message.id !== id) return lane;
    releaseAttachments(lane[0].attachments);
    const [, next, ...rest] = lane;
    if (!next) return NO_OUTGOING;
    return [delivered ? { ...next, afterMessageId: id } : next, ...rest];
  });
}

export function clearOutgoing(key: string) {
  updateLane(key, (lane) => {
    for (const turn of lane) releaseAttachments(turn.attachments);
    return NO_OUTGOING;
  });
}

// Creating a named conversation moves all its first messages atomically, before the host
// opens it. Even two surfaces observing the named chat can only claim the same head once.
export function moveOutgoing(source: string, destination: string) {
  useGemieOutbox.setState((state) => {
    const lane = state.lanes.get(source);
    if (!lane) return state;
    const lanes = new Map(state.lanes);
    lanes.delete(source);
    lanes.set(destination, [
      ...lane.map((turn) => ({ ...turn, needsConversation: false, state: 'waiting' as const })),
      ...(lanes.get(destination) ?? []),
    ]);
    return { lanes };
  });
}

// Like composer drafts, the outbox survives navigation and belongs to one signed-in account.
useComposerDraftStore.subscribe((state, previous) => {
  if (state.account === previous.account) return;
  for (const key of useGemieOutbox.getState().lanes.keys()) {
    if (JSON.parse(key)[0] === previous.account) clearOutgoing(key);
  }
});

/**
 * The network transcript is in request order. The screen is in arrival order: if two messages
 * were already visible when a reply began, the new reply appears after both. Keep a small list
 * of visible IDs from the first queued message onward; older, paginated history stays in its
 * original order, and confirming an outgoing row replaces it in place.
 */
export function useOutgoingTimeline(
  key: string,
  messages: Message[],
  outgoing: readonly OutgoingTurn[],
) {
  const published = useRef<{ key: string; ids: string[] } | null>(null);
  const view = useMemo(() => {
    const previous = published.current?.key === key ? published.current.ids : [];
    if (!outgoing.length && !previous.length) return { messages, ids: [] };
    const byId = new Map(messages.map((message) => [message.id, message]));
    for (const turn of outgoing) {
      if (!byId.has(turn.message.id)) byId.set(turn.message.id, turn.message);
    }
    const ordered = Array.from(byId.values());
    const local = new Set([...previous, ...outgoing.map((turn) => turn.message.id)]);
    const start = ordered.findIndex((message) => local.has(message.id));
    if (start < 0) return { messages, ids: [] };
    const tail = ordered.slice(start);
    const remaining = new Map(tail.map((message) => [message.id, message]));
    const visible: Message[] = [];
    for (const id of previous) {
      const message = remaining.get(id);
      if (message) {
        visible.push(message);
        remaining.delete(id);
      }
    }
    visible.push(...remaining.values());
    const same = visible.every((message, index) => message === tail[index]);
    return {
      messages: same ? ordered : [...ordered.slice(0, start), ...visible],
      ids: same && !outgoing.length ? [] : visible.map((message) => message.id),
    };
  }, [key, messages, outgoing]);
  useLayoutEffect(() => {
    published.current = view.ids.length ? { key, ids: view.ids } : null;
  }, [key, view]);
  return view.messages;
}
