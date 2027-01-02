/**
 * Publishes the support gemies whose Oxy account now exists.
 *
 * A support gemie's row is seeded before her account is (migration 0216): Oxy mints an official bot from
 * its own registry, and until then the row names `pending-oxy-account:<handle>`, which Oxy resolves to
 * nobody. This runs after every rollout (`scripts/seed.ts`) and, once Oxy answers the handle, writes the
 * account and lists her. Nobody has to order the two deploys.
 *
 * - **Only an official bot.** The profile must say `kind: 'bot'`. Oxy makes every other bot's handle end in
 *   `bot`, so a bot that answers to the bare handle is the registry's, and a person who took the handle
 *   first is never made into her.
 * - **Idempotent, and never the deploy's problem.** The write matches the placeholder, so it happens once.
 *   An account that is not there yet, or an Oxy that cannot answer, is logged and tried again next time.
 */
import { getDb } from '../../db/index.js';
import {
  adoptPendingAgentAccount,
  findAgentById,
  setMissingAgentOwner,
} from '../../db/agents/agentRepository.js';
import { oxyProfileOfHandle } from '../agent-identity.js';
import { log } from '../logger.js';
import { oxy } from '../oxy.js';
import { OXANA_GEMIE_ID } from './tenants.js';

const PENDING = 'pending-oxy-account:';
const OXANA_HANDLE = 'oxana';

/** What is asked of Oxy, for a test. */
export interface SupportSeedOxy {
  /** The account a handle names, or `null` when Oxy knows no such handle. */
  profile(handle: string): Promise<{ id: string; kind?: string } | null>;
  /** The bot's direct parent, or `null` when Oxy does not say. */
  parent(accountId: string): Promise<string | null>;
}

const liveOxy: SupportSeedOxy = {
  profile: oxyProfileOfHandle,
  parent: async (accountId) => (await oxy.accounts.get(accountId)).parentAccountId ?? null,
};

/**
 * The parent that owns her, as `createAgent` stores it. Oxy tells it to members of the account only, which
 * a deploy is not today: then it stays empty, as Alia's is, and who may edit her is asked of Oxy anyway.
 */
async function parentOf(source: SupportSeedOxy, accountId: string): Promise<string | null> {
  try {
    return await source.parent(accountId);
  } catch (err) {
    log.seed.info({ err, accountId }, 'Oxy did not say who owns the support gemie; left empty');
    return null;
  }
}

export type SupportSeedOutcome = 'published' | 'pending' | 'unchanged' | 'failed';

export async function publishSupportGemie(
  input: { agentId: string; handle: string },
  source: SupportSeedOxy = liveOxy,
): Promise<SupportSeedOutcome> {
  const { agentId, handle } = input;
  const placeholder = `${PENDING}${handle}`;
  try {
    const row = await findAgentById(getDb(), agentId);
    if (row === null) {
      log.seed.warn({ agentId }, 'The support gemie has no row to publish');
      return 'unchanged';
    }
    const held = row.identity.source === 'oxy' ? row.identity.oxyAccountId : null;
    if (held !== placeholder) {
      if (held === null || row.ownerOxyAccountId !== null) return 'unchanged';
      const owner = await parentOf(source, held);
      if (owner !== null) await setMissingAgentOwner(getDb(), agentId, held, owner);
      return 'unchanged';
    }
    const profile = await source.profile(handle);
    if (profile === null || profile.id === '') {
      log.seed.info({ handle }, 'The support gemie has no Oxy account yet; she stays unlisted');
      return 'pending';
    }
    if (profile.kind !== 'bot') {
      log.seed.error(
        { handle, kind: profile.kind },
        'The support gemie’s handle is an account that is not a bot; she stays unlisted',
      );
      return 'pending';
    }
    const published = await adoptPendingAgentAccount(getDb(), {
      agentId,
      placeholder,
      oxyAccountId: profile.id,
      ownerOxyAccountId: await parentOf(source, profile.id),
    });
    if (published) log.seed.info({ handle, agentId }, 'The support gemie has her account');
    return published ? 'published' : 'unchanged';
  } catch (err) {
    log.seed.error(
      { err, handle },
      'Could not publish the support gemie; the next deploy tries again',
    );
    return 'failed';
  }
}

export async function seedOxana(): Promise<void> {
  await publishSupportGemie({ agentId: OXANA_GEMIE_ID, handle: OXANA_HANDLE });
}
