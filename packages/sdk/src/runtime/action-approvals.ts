import { useCallback, useEffect, useState } from 'react';
import { useRealtimeEvent, useRealtimeReset } from '../realtime/react';
import { useGemieApi } from './api';
import { API_ROUTES } from './routes';

const STATUS_ORDER = {
  pending: 0,
  approved: 1,
  executing: 2,
  executed: 3,
  failed: 3,
  rejected: 3,
  expired: 3,
};

export interface ActionApproval {
  id: string;
  conversationId: string;
  messageId: string | null;
  preview: {
    title: string;
    action: 'send' | 'approve';
    fields: { name: string; label: string; value: string }[];
  };
  status: keyof typeof STATUS_ORDER;
  expiresAt: string;
  decidedAt: string | null;
  error: string | null;
}

type DecideAction = (id: string, decision: 'approve' | 'reject') => Promise<void>;
export interface ConversationActionApprovals {
  entries: readonly ActionApproval[];
  decide: DecideAction;
}

const NO_ENTRIES: readonly ActionApproval[] = [];

export function useConversationActionApprovals(
  userId: string | undefined,
  conversationId: string | undefined,
  streaming: boolean,
): ConversationActionApprovals {
  const api = useGemieApi();
  const scope = userId && conversationId ? JSON.stringify([userId, conversationId]) : undefined;
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    entries: readonly ActionApproval[];
  }>();
  const entries = snapshot?.scope === scope ? (snapshot?.entries ?? NO_ENTRIES) : NO_ENTRIES;

  const refresh = useCallback(
    (signal?: AbortSignal) => {
      if (!scope || !conversationId) return;
      void api
        .get<{ approvals: ActionApproval[] }>(API_ROUTES.actionApprovals.list, {
          params: { conversationId },
          signal,
        })
        .then(({ data }) => {
          if (signal?.aborted || !Array.isArray(data?.approvals)) return;
          setSnapshot((previous) => {
            const known = previous?.scope === scope ? previous.entries : NO_ENTRIES;
            const byId = new Map(known.map((entry) => [entry.id, entry]));
            return {
              scope,
              entries: [...data.approvals].reverse().map((entry) => {
                const old = byId.get(entry.id);
                return old && STATUS_ORDER[old.status] > STATUS_ORDER[entry.status] ? old : entry;
              }),
            };
          });
        })
        .catch(() => undefined);
    },
    [api, conversationId, scope],
  );

  useEffect(() => {
    if (streaming) return;
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh, streaming]);

  useRealtimeEvent('conversation', ({ data }) => {
    const change = data as { conversation?: { id?: string } };
    if (change.conversation?.id === conversationId) refresh();
  });
  useRealtimeReset(refresh);

  // The account event is the usual wake. Poll only while a decision or provider receipt is due.
  const awaitingDecision = entries.some((entry) => STATUS_ORDER[entry.status] < 3);
  useEffect(() => {
    if (!awaitingDecision) return;
    const controller = new AbortController();
    const timer = setInterval(() => refresh(controller.signal), 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [awaitingDecision, refresh]);

  const decide = useCallback<DecideAction>(
    async (id, decision) => {
      if (!scope) return;
      const { data } = await api.post<ActionApproval>(
        API_ROUTES.actionApprovals.decide(id, decision),
      );
      setSnapshot((previous) =>
        previous?.scope !== scope
          ? previous
          : {
              scope,
              entries: previous.entries.map((entry) =>
                entry.id === id && STATUS_ORDER[entry.status] <= STATUS_ORDER[data.status]
                  ? data
                  : entry,
              ),
            },
      );
    },
    [api, scope],
  );

  return { entries, decide };
}
