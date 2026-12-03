import { create } from 'zustand';

/** A call somebody asked for, waiting for the screen that shows its conversation. */
export interface VoiceCallRequest {
  readonly conversationId: string;
  readonly accountId: string | null;
  readonly actorId: string;
  readonly at: number;
}

/** How long a request waits for its screen. A navigation that never arrives must not open a call later. */
export const CALL_REQUEST_TTL_MS = 15_000;

interface VoiceCallRequestStore {
  request: VoiceCallRequest | null;
  ask: (conversationId: string, accountId: string | null, actorId: string) => void;
  clear: () => void;
}

/**
 * Where a call is asked for, apart from where it opens.
 *
 * A new-chat route makes the conversation and the host navigates to it. The originating launcher
 * asks here; the launcher showing that conversation (for that account, in time) takes the request
 * and opens the call. An existing conversation opens its own call directly on the press.
 */
export const useVoiceCallRequests = create<VoiceCallRequestStore>((set) => ({
  request: null,
  ask: (conversationId, accountId, actorId) =>
    set({ request: { conversationId, accountId, actorId, at: Date.now() } }),
  clear: () => set({ request: null }),
}));

/** Whether `request` is for this conversation and account, and still worth opening. */
export function isRequestFor(
  request: VoiceCallRequest | null,
  conversationId: string | undefined,
  accountId: string | null,
  actorId: string,
  now = Date.now(),
): boolean {
  return (
    request !== null &&
    conversationId !== undefined &&
    request.conversationId === conversationId &&
    request.accountId === accountId &&
    request.actorId === actorId &&
    now - request.at <= CALL_REQUEST_TTL_MS
  );
}
