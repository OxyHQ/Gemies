import { findAgentById } from '../../db/agents/agentRepository.js';
import { getDb } from '../../db/index.js';

/** Whether `gemieId` is a gemie of this person's own: only its owner pays for or manages its phone. */
export async function ownsGemie(userId: string, gemieId: string): Promise<boolean> {
  const agent = await findAgentById(getDb(), gemieId);
  return agent !== null && (agent.ownerOxyAccountId ?? agent.author) === userId;
}
