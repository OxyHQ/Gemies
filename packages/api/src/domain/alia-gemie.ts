/**
 * Alia, the official global gemie (ADR 0034 §2).
 *
 * One `agents` row that everybody uses, seeded by migration 0135 and matched by this id, never by
 * name or handle. What made Alia different is configuration of that row (`memory_store = 'nilo'`,
 * `reach = 'person'`, `mailbox = false`, `task_authority = 'standing'`, no `computer` grant), so
 * this id decides nothing about how a turn runs, and a client recognises her by those attributes. It
 * is read for two things:
 *
 *  - the default gemie (ADR 0034 §4): a turn, a conversation, a call or a task that names no gemie
 *    is Alia's (`lib/alia-gemie.ts`), and so are the lanes that exist only for her (her outreach
 *    conversation, the system channel bots);
 *  - rooms: a group or a space room belongs to her gemie, the one that is everybody's
 *    ({@link ROOM_GEMIE_ID}); its speakers are its members.
 *
 * The public wire names a gemie by its id, hers included; a room names none
 * (`lib/chat/conversation-summary.ts` `wireGemieId`).
 *
 * A leaf: imports nothing.
 */

export const ALIA_GEMIE_ID = '01a1cf00-cecf-7a24-868b-42b452105a6f';

/**
 * The gemie a group or a space room belongs to (ADR 0034 §1: every conversation belongs to one). A
 * room has no lead — its speakers are its `conversation_members` — so it belongs to the gemie that is
 * everybody's rather than to one of its members, and nothing reads this column to find who speaks.
 */
export const ROOM_GEMIE_ID = ALIA_GEMIE_ID;
