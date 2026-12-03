import {
  type ApprovalDecision,
  type ApprovalDetails,
  type ApprovalGrant,
  ApprovalExpiredError,
} from '@gemies/sdk/runtime';
import { isAxiosError } from 'axios';
import apiClient from '@/shared/api/client';
import { API_ROUTES } from '@/shared/api/routes';

/**
 * Carries the person's answer to a coding CLI that asked to run something on their computer
 * (Gemies ADR 0043 §5): approve it once, allow it for the session, decline it (with the words the
 * agent is told) or stop the turn, for one request of one external agent. The CLI waits for it;
 * Gemies hands it on to the person's computer.
 *
 * This is the CLI's own prompt to the person who runs it — the answer goes to Gemies and nowhere
 * else, and nothing here is an Oxy grant. A 404 means the question is no longer open (it timed out,
 * or its turn ended), and a 409 that it was answered differently from another screen: the
 * conversation shows that, rather than offering a retry. Sending the same answer again is harmless.
 */
export async function decideApproval(
  requestId: string,
  agentId: string,
  decision: ApprovalDecision,
  details: ApprovalDetails = {},
): Promise<void> {
  try {
    await apiClient.post(API_ROUTES.agents.external.approval(agentId, requestId), {
      decision,
      ...(details.optionId === undefined ? {} : { optionId: details.optionId }),
      ...(details.feedback === undefined ? {} : { feedback: details.feedback }),
    });
  } catch (error) {
    if (isAxiosError(error) && (error.response?.status === 404 || error.response?.status === 409)) {
      throw new ApprovalExpiredError();
    }
    throw error;
  }
}

/** What the person allowed for the rest of this conversation's session with a coding CLI. */
export async function listApprovalGrants(
  agentId: string,
  conversationId: string,
): Promise<readonly ApprovalGrant[]> {
  const { data } = await apiClient.get<{ grants: ApprovalGrant[] }>(
    API_ROUTES.agents.external.approvalGrants(agentId),
    { params: { conversationId } },
  );
  return data.grants;
}

/** Takes one allowance back: the next such question is asked again. */
export async function revokeApprovalGrant(agentId: string, grantId: string): Promise<void> {
  await apiClient.delete(API_ROUTES.agents.external.approvalGrant(agentId, grantId));
}
