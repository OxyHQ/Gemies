/**
 * Alia's gemie: the official, global `agents` row everybody uses (ADR 0034 §2), seeded with this
 * fixed id. A client that addresses her by id — her thread, her connected accounts — uses it. A
 * leaf: imports nothing.
 */
export const ALIA_GEMIE_ID = '01a1cf00-cecf-7a24-868b-42b452105a6f';

/** Older Alia messages and activity frames used a symbolic id or no actor id. */
export function canonicalGemieId(agentId: string | null): string {
  return agentId === null || agentId === 'alia' ? ALIA_GEMIE_ID : agentId;
}

/** Visual identities belong to named Gemies. Alia uses her own light mark. */
export function hasAgentAvatar(participant: { id: string }): boolean {
  return canonicalGemieId(participant.id) !== ALIA_GEMIE_ID;
}

/** An outgoing call to another Gemie. Talking to Alia uses her inline voice mode. */
export function isGemieCall(agentId: string | undefined): boolean {
  return canonicalGemieId(agentId ?? null) !== ALIA_GEMIE_ID;
}

export function isDirectGemie(actorId: string | null, directGemieId: string | undefined): boolean {
  return (
    directGemieId === undefined || canonicalGemieId(actorId) === canonicalGemieId(directGemieId)
  );
}
