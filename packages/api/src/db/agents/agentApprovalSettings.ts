import { and, eq } from 'drizzle-orm';
import type { Executor } from '../index';
import { agents } from '../schema/agents';

export async function readAgentApprovalSetting(db: Executor, agentId: string, owner?: string) {
  const [row] = await db
    .select({ enabled: agents.actionApprovalsEnabled })
    .from(agents)
    .where(
      and(
        eq(agents.id, agentId),
        owner === undefined ? undefined : eq(agents.ownerOxyAccountId, owner),
      ),
    );
  return row ?? null;
}

export async function updateAgentApprovalSetting(
  db: Executor,
  agentId: string,
  owner: string,
  enabled: boolean,
) {
  const [row] = await db
    .update(agents)
    .set({ actionApprovalsEnabled: enabled })
    .where(and(eq(agents.id, agentId), eq(agents.ownerOxyAccountId, owner)))
    .returning({ enabled: agents.actionApprovalsEnabled });
  return row ?? null;
}
