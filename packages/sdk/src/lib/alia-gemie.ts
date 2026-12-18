/**
 * Alia's gemie: the official, global `agents` row everybody uses (ADR 0034 §2), seeded with this
 * fixed id. A client that addresses her by id — her thread, her connected accounts — uses it. A
 * leaf: imports nothing.
 */
export const ALIA_GEMIE_ID = '01a1cf00-cecf-7a24-868b-42b452105a6f';

/**
 * A conversation's gemie as this SDK and the apps built on it read it: `null` for Alia's own
 * conversations, as the wire always spelled her.
 *
 * The wire is moving to the gemie's real id (ADR 0034 §6): Alia's conversations will carry her
 * row's id, and only a room (a group, a space's room, a conversation between gemies) carries `null`.
 * Reading her id back as `null` where a conversation enters this SDK keeps every installed client's
 * meaning across that change, whichever of the two spellings the API sends. Transitional: it goes
 * when these clients read her row's attributes (`reach`) instead, as the Bloom app does.
 */
export function legacyConversationAgentId<T extends string | null | undefined>(
  agentId: T,
): T | null {
  return agentId === ALIA_GEMIE_ID ? null : agentId;
}
