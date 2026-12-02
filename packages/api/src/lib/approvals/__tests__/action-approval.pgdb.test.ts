import type { ApprovalScope } from '../../../domain/action-approval';
import { bindApprovalTarget } from '../../agent/tool-effects';
import { randomUUID } from 'node:crypto';
import { tool, type ToolSet } from 'ai';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  type ActionApproval,
  claimActionContinuation,
  claimActionExecution,
  decideActionApproval,
  expireActionApprovals,
  failInterruptedExecutions,
  finishActionContinuation,
  findOriginApproval,
  getActionApproval,
} from '../../../db/approvals/actionApprovalRepository';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { declareToolEffect } from '../../agent/tool-effects';
import { ActionApprovalGate, applyApprovalPolicy, executeApprovedAction } from '../policy';

vi.mock('../../../db/agents/agentApprovalSettings.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../db/agents/agentApprovalSettings.js')>()),
  // These gate fixtures give their owner synthetic agent ids.
  readAgentApprovalSetting: async () => ({ enabled: true }),
}));
vi.mock('../../realtime/conversations.js', () => ({
  publishConversation: vi.fn(async () => undefined),
}));

let db: ApiDatabase;
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('No test database');
  db = connected;
});
afterAll(() => closePostgres());

const input = { to: 'recipient@example.test', subject: 'Draft', body: '  Exact body\n' };
const options = { toolCallId: 'original', messages: [] };

function setup(
  origin?: {
    oxyUserId: string;
    agentId: string;
    origin: ActionApproval['origin'];
    originId: string;
    conversationId: string;
    approvalScope?: ApprovalScope;
  },
  enabled = true,
) {
  const scope = origin ?? {
    oxyUserId: randomUUID(),
    agentId: randomUUID(),
    origin: 'chat',
    originId: randomUUID(),
    conversationId: randomUUID(),
  };
  const gate = new ActionApprovalGate(scope);
  const send = vi.fn(async (_args: typeof input) => ({ messageId: 'sent-once' }));
  const schedule = vi.fn(async () => 'scheduled');
  const draftTool = () =>
    tool({
      inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
      execute: send,
    });
  const tools: ToolSet = {
    sendEmail: declareToolEffect(draftTool(), 'outgoing', { connector: 'email' }),
    alternative: declareToolEffect(draftTool(), 'outgoing', { connector: 'other-connector' }),
    continueInBackground: tool({ inputSchema: z.object({ task: z.string() }), execute: schedule }),
  };
  const executors = applyApprovalPolicy(tools, gate, async () => enabled);
  return { scope, gate, tools, executors, send, schedule };
}

async function draft(run: ReturnType<typeof setup>) {
  expect(await run.tools.sendEmail.execute?.(input, options)).toMatchObject({
    status: 'awaiting_approval',
    approvalId: expect.any(String),
  });
  if (!run.gate.current) throw new Error('Draft was not stored');
  expect(run.send).not.toHaveBeenCalled();
  await run.gate.park();
  return run.gate.current;
}

it('uses one immutable draft and one execution claim across concurrent approvals', async () => {
  const run = setup();
  const saved = await draft(run);
  const claims = await Promise.all([
    decideActionApproval(db, saved.oxyUserId, saved.id, 'approved'),
    decideActionApproval(db, saved.oxyUserId, saved.id, 'approved'),
  ]);
  expect(claims.map((row) => row?.status)).toEqual(['approved', 'approved']);
  expect(await decideActionApproval(db, randomUUID(), saved.id, 'rejected')).toBeNull();
  const rebuilt = setup(run.scope);
  const dispatches = await Promise.allSettled(
    claims
      .filter((row) => row !== null)
      .map((row) => executeApprovedAction(db, row, rebuilt.executors)),
  );
  expect(dispatches.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  expect(rebuilt.send).toHaveBeenCalledExactlyOnceWith(
    input,
    expect.objectContaining({
      toolCallId: saved.idempotencyKey,
    }),
  );
  expect(await decideActionApproval(db, saved.oxyUserId, saved.id, 'rejected')).toMatchObject({
    status: 'executed',
    result: { messageId: 'sent-once' },
    decidedBy: saved.oxyUserId,
    args: input,
  });
  expect(run.send).not.toHaveBeenCalled();
});

it('a retry of a parked origin never sends directly after the owner turns approvals off', async () => {
  const run = setup();
  const saved = await draft(run);
  const retry = setup(run.scope, false);
  expect(await retry.tools.sendEmail.execute?.(input, options)).toMatchObject({
    status: 'awaiting_approval',
    approvalId: saved.id,
  });
  expect(retry.send).not.toHaveBeenCalled();
  expect(await getActionApproval(db, saved.oxyUserId, saved.id)).toMatchObject({
    status: 'pending',
  });
});

it('a rejection prevents dispatch and fences rewording, connector changes and handoffs', async () => {
  const run = setup();
  const saved = await draft(run);
  const rejected = await decideActionApproval(db, saved.oxyUserId, saved.id, 'rejected');
  expect(rejected?.status).toBe('rejected');
  const restarted = setup(run.scope);
  for (const [name, args] of [
    ['sendEmail', input],
    ['sendEmail', { ...input, body: 'Different words' }],
    ['alternative', { ...input, to: 'other-channel' }],
    ['continueInBackground', { task: 'Send it through another channel' }],
  ] as const) {
    expect(await restarted.tools[name].execute?.(args, options)).toMatchObject({
      status: 'rejected',
    });
  }
  expect(await decideActionApproval(db, saved.oxyUserId, saved.id, 'approved')).toMatchObject({
    status: 'rejected',
  });
  if (!rejected) throw new Error('Expected a rejected draft');
  await executeApprovedAction(db, rejected, restarted.executors);
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.schedule).not.toHaveBeenCalled();
});

it('expiry wins against an approval at its deadline and never dispatches', async () => {
  const run = setup();
  const saved = await draft(run);
  const expired = await decideActionApproval(
    db,
    saved.oxyUserId,
    saved.id,
    'approved',
    saved.expiresAt,
  );
  expect(expired).toMatchObject({ status: 'expired', decidedBy: null });
  if (!expired) throw new Error('Expected an expired draft');
  await executeApprovedAction(db, expired, run.executors);
  expect(run.send).not.toHaveBeenCalled();
  expect(await claimActionExecution(db, saved)).toBeNull();
});

it('a worker death after claiming an effect cannot cause another dispatch', async () => {
  const run = setup();
  const saved = await draft(run);
  await decideActionApproval(db, saved.oxyUserId, saved.id, 'approved');
  const interrupted = await claimActionExecution(db, saved);
  const executingAt = interrupted?.executingAt;
  if (!executingAt) throw new Error('Expected an execution claim');
  // Record expiry relative to the claim, then use an isolated transaction for the global sweep.
  await db
    .transaction(async (tx) => {
      await failInterruptedExecutions(tx, new Date(executingAt.getTime() + 1));
      expect(await getActionApproval(tx, saved.oxyUserId, saved.id)).toMatchObject({
        status: 'failed',
        error: expect.stringContaining('outcome is unknown'),
      });
      tx.rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== 'Rollback') throw error;
    });
});

it.each(['work', 'routine'] as const)(
  'parks and releases a %s continuation once',
  async (origin) => {
    const run = setup({
      origin,
      oxyUserId: randomUUID(),
      agentId: randomUUID(),
      originId: randomUUID(),
      conversationId: randomUUID(),
    });
    await run.tools.sendEmail.execute?.(input, options);
    const saved = run.gate.current;
    if (!saved) throw new Error('Expected the persisted draft');
    expect(await claimActionContinuation(db, saved.id, new Date())).toBeNull();
    await decideActionApproval(db, saved.oxyUserId, saved.id, 'approved');
    expect(await claimActionContinuation(db, saved.id, new Date())).toBeNull();
    await run.gate.park();
    const resume = await Promise.all([
      claimActionContinuation(db, saved.id, new Date()),
      claimActionContinuation(db, saved.id, new Date()),
    ]);
    expect(resume.filter(Boolean)).toHaveLength(1);
    const claim = resume.find((row) => row !== null);
    if (!claim) throw new Error('Expected a continuation claim');
    await executeApprovedAction(db, claim, run.executors);
    await finishActionContinuation(db, claim);
    expect(run.send).toHaveBeenCalledTimes(1);
    expect(await claimActionContinuation(db, saved.id, new Date())).toBeNull();
  },
);

it('an unattended sweep expires a parked draft and releases a terminal continuation', async () => {
  const run = setup();
  const saved = await draft(run);
  await db.transaction(async (tx) => {
    // Limit this sweep fixture to its own record.
    await expireActionApprovals(tx, saved.expiresAt, saved.id);
  });
  const claim = await claimActionContinuation(db, saved.id, new Date());
  expect(claim?.status).toBe('expired');
  expect(run.send).not.toHaveBeenCalled();
});

it('blocks a rejected request’s descendants and allows the person to ask again', async () => {
  const run = setup();
  const saved = await draft(run);
  const scope = run.gate.descendantScope;
  const running = setup(
    { ...run.scope, origin: 'work', originId: randomUUID(), approvalScope: scope },
    false,
  );
  expect(
    await running.tools.continueInBackground.execute?.({ task: 'Check the plan' }, options),
  ).toBe('scheduled');
  const before = setup({
    ...run.scope,
    origin: 'work',
    originId: randomUUID(),
    approvalScope: scope,
  });
  // An already offered matching child draft cannot dispatch after its parent is rejected.
  const offered = await draft(before);
  await decideActionApproval(db, saved.oxyUserId, offered.id, 'approved');
  await decideActionApproval(db, saved.oxyUserId, saved.id, 'rejected');
  expect(await running.tools.alternative.execute?.(input, options)).toMatchObject({
    status: 'rejected',
  });
  expect(running.send).not.toHaveBeenCalled();
  if (!before.gate.current) throw new Error('Expected the child draft');
  expect(
    await executeApprovedAction(
      db,
      { ...before.gate.current, status: 'approved' },
      before.executors,
    ),
  ).toMatchObject({ status: 'rejected' });
  expect(before.send).not.toHaveBeenCalled();

  for (const origin of ['work', 'routine'] as const) {
    const next = setup({
      ...run.scope,
      origin,
      originId: randomUUID(),
      conversationId: randomUUID(),
      approvalScope: scope,
    });
    expect(
      await next.tools.alternative.execute?.({ ...input, body: 'A complete paraphrase' }, options),
    ).toMatchObject({ status: 'rejected', message: expect.stringContaining('Do not retry') });
    expect(await findOriginApproval(db, saved.oxyUserId, origin, next.scope.originId)).toBeNull();
    expect(next.send).not.toHaveBeenCalled();
  }

  const laterHumanTurn = setup({ ...run.scope, originId: randomUUID() });
  await draft(laterHumanTurn);
});

it('expiry closes its card without vetoing another request or related work', async () => {
  const run = setup();
  const saved = await draft(run);
  await decideActionApproval(db, saved.oxyUserId, saved.id, 'approved', saved.expiresAt);
  expect(await getActionApproval(db, saved.oxyUserId, saved.id)).toMatchObject({
    status: 'expired',
  });
  const retry = setup(run.scope);
  expect(await retry.tools.sendEmail.execute?.(input, options)).toMatchObject({
    status: 'expired',
  });
  expect(retry.send).not.toHaveBeenCalled();
  await draft(
    setup({
      ...run.scope,
      origin: 'work',
      originId: randomUUID(),
      approvalScope: run.gate.descendantScope,
    }),
  );
  await draft(setup({ ...run.scope, originId: randomUUID() }));
});

it('matches only the exact connector action across sibling origins of a request', async () => {
  const initial = setup();
  const request = initial.gate.descendantScope;
  const sibling = () =>
    setup({ ...initial.scope, origin: 'work', originId: randomUUID(), approvalScope: request });
  const toolName = 'mcp_reports__update';
  function connector(owner: ReturnType<typeof setup>, server: string) {
    const tools: ToolSet = {
      [toolName]: bindApprovalTarget(
        tool({
          inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
          execute: owner.send,
        }),
        () => server,
      ),
    };
    applyApprovalPolicy(tools, owner.gate, async () => true);
    return tools[toolName];
  }

  const first = sibling();
  await connector(first, 'server-1').execute?.(input, options);
  const saved = first.gate.current;
  if (!saved) throw new Error('Expected an MCP draft');
  await decideActionApproval(db, saved.oxyUserId, saved.id, 'rejected');

  const duplicate = sibling();
  expect(
    await connector(duplicate, 'server-1').execute?.(
      { ...input, to: ' RECIPIENT@EXAMPLE.TEST ' },
      options,
    ),
  ).toMatchObject({ status: 'rejected' });
  expect(duplicate.send).not.toHaveBeenCalled();

  expect(await connector(sibling(), 'server-2').execute?.(input, options)).toMatchObject({
    status: 'awaiting_approval',
  });
  expect(
    await connector(sibling(), 'server-1').execute?.({ ...input, body: 'New content' }, options),
  ).toMatchObject({ status: 'awaiting_approval' });
  const unrelatedEmail = sibling();
  const email = await draft(unrelatedEmail);
  const approved = await decideActionApproval(db, email.oxyUserId, email.id, 'approved');
  if (!approved) throw new Error('Expected the email to be approved');
  expect(await executeApprovedAction(db, approved, unrelatedEmail.executors)).toMatchObject({
    status: 'executed',
  });
  expect(unrelatedEmail.send).toHaveBeenCalledTimes(1);
});

it.each(['get_and_send_report', 'arbitrary_opaque_call'])(
  'parks a connector tool without a declared effect (%s)',
  async (name) => {
    const run = setup();
    // Only runtime source metadata confers a read effect.
    const tools: ToolSet = {
      [name]: tool({ inputSchema: z.object({}), execute: async () => run.send(input) }),
    };
    applyApprovalPolicy(tools, run.gate, async () => true);
    expect(await tools[name].execute?.({}, options)).toMatchObject({ status: 'awaiting_approval' });
    expect(run.send).not.toHaveBeenCalled();
  },
);
