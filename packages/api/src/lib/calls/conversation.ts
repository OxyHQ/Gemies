/** Where a call happens, so what is said on it belongs to a conversation the person can see. */

import { listGroupMembers } from '../../db/chat/conversationMemberRepository.js';
import { findConversation } from '../../db/chat/conversationRepository.js';
import { getDb } from '../../db/index.js';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import type { HydratedAgent } from '../agent-identity.js';
import { openGemieThread } from '../gemie-thread.js';

/**
 * The chat the call was asked for in, when that is the person's own one-to-one chat with this
 * gemie, else the gemie's thread with them.
 */
export async function callConversation(
  oxyUserId: string,
  agent: HydratedAgent,
  asked: string | undefined,
): Promise<string> {
  const db = getDb();
  if (asked !== undefined) {
    const conversation = await findConversation(db, oxyUserId, asked);
    if (
      conversation &&
      (conversation.agentId ?? ALIA_GEMIE_ID) === agent._id &&
      (await listGroupMembers(db, oxyUserId, asked)).length === 0
    )
      return asked;
  }
  return (await openGemieThread(db, agent, oxyUserId)).conversation.conversationId;
}
