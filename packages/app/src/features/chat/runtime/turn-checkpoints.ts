import {
  type TurnCheckpointList,
  type TurnRevertAnswer,
  turnRevertRefusalOf,
} from '@gemies/sdk/runtime';
import { isAxiosError } from 'axios';
import apiClient from '@/shared/api/client';
import { API_ROUTES } from '@/shared/api/routes';
import { useI18nStore } from '@/shared/i18n/i18n-store';

/**
 * A coding agent's per-turn checkpoints (Gemies ADR 0052): what each write turn changed in a
 * conversation, and putting the folder on the person's computer back to before one.
 */
export async function listTurnCheckpoints(
  agentId: string,
  conversationId: string,
): Promise<TurnCheckpointList> {
  const { data } = await apiClient.get<TurnCheckpointList>(
    API_ROUTES.agents.external.checkpoints(agentId),
    { params: { conversationId } },
  );
  return data;
}

/**
 * Asks the person's computer to go back to before a turn. A refusal is an answer the conversation
 * words (409 says why; 503, the computer is not connected); anything else is a failed request. The
 * locale is for the note the server leaves in the thread.
 */
export async function revertTurnCheckpoint(
  agentId: string,
  checkpointId: string,
): Promise<TurnRevertAnswer> {
  try {
    const { data } = await apiClient.post<{ paths: string[] }>(
      API_ROUTES.agents.external.checkpointRevert(agentId, checkpointId),
      { locale: useI18nStore.getState().locale },
    );
    return { ok: true, paths: data.paths };
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 409) {
      const reason = (error.response.data as { reason?: unknown } | undefined)?.reason;
      return { ok: false, reason: turnRevertRefusalOf(reason) };
    }
    if (isAxiosError(error) && error.response?.status === 503) {
      return { ok: false, reason: 'offline' };
    }
    throw error;
  }
}
