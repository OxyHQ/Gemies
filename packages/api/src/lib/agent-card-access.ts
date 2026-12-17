/**
 * Who may see a gemie's card: the one rule `GET /agents/:id` and `GET /agents/handle/:username`
 * answer with (`routes/agents/crud.ts`), and the one gemies.ai's pages of a gemie read
 * (`routes/webDocuments.ts`) for a reader with no session, so a page never shows a gemie the API
 * would not.
 *
 * - A caller who may EDIT it (`account:act_as` on its bot account) sees it, and so does everybody on
 *   every person's own assistant (Alia), whose card is theirs to read for granting her their own
 *   accounts (ADR 0035 as amended).
 * - Anybody else sees it only when it is published and Oxy lets it open on the request's surface
 *   (ADR 0021). A draft, an agent confined to another app and an agent that does not exist look alike.
 */

import type { AgentRecord } from '../db/agents/agentRepository.js';
import { callerMayEditAgent, isPersonsOwnAssistant } from './agent-account.js';
import { agentOpensOn } from './agent-availability.js';
import { gemieOxyAccountId } from './gemie-oxy-actor.js';

export interface AgentCardAccess {
  /**
   * `visible`; `hidden` (a draft, or out of reach of the surface); `unavailable` when Oxy could not
   * say where it opens. The API's card answers both of the last two with its one 404; a page tells
   * them apart, so an Oxy outage is never a 404 a search engine keeps.
   */
  readonly verdict: 'visible' | 'hidden' | 'unavailable';
  readonly mayEdit: boolean;
  readonly mayGrantAccounts: boolean;
}

export async function agentCardAccess(
  found: AgentRecord,
  caller: { readonly oxyUserId: string | undefined; readonly accessToken: string | undefined },
  surface: () => Promise<string | null>,
): Promise<AgentCardAccess> {
  const mayEdit = await callerMayEditAgent(found, caller);
  /**
   * Who may grant it their own connected accounts (ADR 0035 as amended): its editors, and on every
   * person's own assistant (Alia) every person. Her card is theirs to read for that, though she is
   * not listed (a draft-like `is_published = false` until her Oxy account exists). A gemie with no
   * Oxy account has no actor to use one with (ADR 0036). The same rule as `loadGrantableGemie`.
   */
  const mayGrantAccounts =
    isPersonsOwnAssistant(found) || (mayEdit && gemieOxyAccountId(found) !== null);
  if (mayEdit || mayGrantAccounts) return { verdict: 'visible', mayEdit, mayGrantAccounts };

  // A draft is not in the catalogue and not addressable by a stranger.
  if (!found.isPublished) return { verdict: 'hidden', mayEdit, mayGrantAccounts };
  // Nor is an agent Oxy confines to another app (ADR 0021). Whoever may edit it or grant it their
  // accounts loads it above for that: editing is not opening. (Alia's account does not exist in Oxy
  // yet, so Oxy places her nowhere; her card is for granting her the person's own accounts.)
  const opens = await agentOpensOn(found, await surface());
  const verdict =
    opens === 'reachable' ? 'visible' : opens === 'out_of_reach' ? 'hidden' : 'unavailable';
  return { verdict, mayEdit, mayGrantAccounts };
}
