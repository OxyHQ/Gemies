import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { agents } from '../../../db/schema/agents';
import { type ToolSet, tool } from 'ai';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createAgent } from '../../../db/agents/agentRepository';
import {
  createAgentSession,
  findAgentSessionById,
} from '../../../db/agents/agentSessionRepository';
import {
  decideActionApproval,
  findOriginApproval,
  getActionApproval,
} from '../../../db/approvals/actionApprovalRepository';
import {
  claimAutomationRunPlan,
  createAutomationDefinition,
  findAutomationRunById,
} from '../../../db/automation/automationDefinitionRepository';
import { createConversation } from '../../../db/chat/conversationRepository';
import { TEST_CHARACTER } from '../../../db/__tests__/support/agent-character';
import { closePostgres, connectPostgres, type ApiDatabase } from '../../../db/index';
import { agentWorkItems } from '../../../db/schema/agent-work';
import { declareToolEffect } from '../../agent/tool-effects';
import { runAgentSession } from '../../agent/runner';
import {
  readAgentApprovalSetting,
  updateAgentApprovalSetting,
} from '../../../db/agents/agentApprovalSettings';
import { runAliaTask } from '../../alia-task-run';
import { ActionApprovalGate, applyApprovalPolicy } from '../policy';
import { wakeActionApprovals } from '../worker';

const state = vi.hoisted(() => ({
  ids: new Set<string>(),
  send: vi.fn(async (_args: { message: string }) => ({ messageId: 'provider-receipt' })),
  generate: vi.fn(),
  pay: vi.fn(async (_args: { amount: number }) => ({ messageId: 'provider-receipt' })),
  relay: vi.fn(async () => undefined),
  linkedOwner: '',
  notified: vi.fn(async () => undefined),
  finalize: vi.fn(async () => ({ creditsCharged: 1 })),
}));

vi.mock('../../../db/approvals/actionApprovalRepository', async (importOriginal) => {
  const repository =
    await importOriginal<typeof import('../../../db/approvals/actionApprovalRepository')>();
  return {
    ...repository,
    listActionContinuations: async (
      ...args: Parameters<typeof repository.listActionContinuations>
    ) => (await repository.listActionContinuations(...args)).filter(({ id }) => state.ids.has(id)),
  };
});
vi.mock('../../../db/integrations/gemieBotRepository.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../db/integrations/gemieBotRepository.js')>()),
  findActiveGemieBotByTelegramId: async () => ({
    id: 'telegram-link',
    userId: state.linkedOwner,
    linkedTelegramUserId: '456',
  }),
}));
vi.mock('../../gemie-telegram-bot-setup.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../gemie-telegram-bot-setup.js')>()),
  relayToGemieBotChat: state.relay,
}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: state.generate,
}));
vi.mock('../../tool-pipeline.js', () => ({
  ToolPipeline: {
    forUser: async ({
      approvalGate,
      agent,
    }: {
      approvalGate?: ActionApprovalGate;
      agent: { _id: string };
    }) => {
      const tools: ToolSet = {
        sendTelegramMessage: declareToolEffect(
          tool({ inputSchema: z.object({ message: z.string() }), execute: state.send }),
          'outgoing',
          { connector: 'telegram' },
        ),
        payInvoice: declareToolEffect(
          tool({ inputSchema: z.object({ amount: z.number() }), execute: state.pay }),
          'spend',
          { connector: 'payments' },
        ),
      };
      return {
        tools,
        routing: {},
        appCatalogPrompt: '',
        approvalExecutors: applyApprovalPolicy(
          tools,
          approvalGate,
          async () => (await readAgentApprovalSetting(db, agent._id))?.enabled === true,
        ),
      };
    },
  },
}));
vi.mock('../../chat-core.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../chat-core.js')>()),
  getAIModel: () => ({}),
  resolveDefaultModel: async () => ({ modelId: 'test/model' }),
  resolveStoredModel: async () => ({ modelId: 'test/model', catalogue: null }),
}));
vi.mock('../../agent-availability.js', () => ({ agentOpensOn: async () => 'reachable' }));
vi.mock('../../agent-identity.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../agent-identity.js')>()),
  attachAgentIdentity: async (agent: object) => ({
    ...agent,
    name: 'Test gemie',
    handle: 'testgemie',
  }),
  agentPromptName: () => 'Test gemie',
}));
vi.mock('../../oxy.js', () => ({ oxy: { users: { get: async () => null } } }));
vi.mock('../../tools/oxy-services.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tools/oxy-services.js')>()),
  listOxyAccountReadTools: async () => [],
}));
vi.mock('../../credits-manager.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../credits-manager.js')>()),
  finalizeCredits: state.finalize,
}));
vi.mock('../../notification-service.js', () => ({ sendNotification: state.notified }));
vi.mock('../../realtime/conversations.js', () => ({
  publishConversation: vi.fn(async () => undefined),
}));
vi.mock('../../../socket.js', () => ({
  getIO: () => null,
  emitAgentActivity: vi.fn(),
  emitLegacyAliaActivity: vi.fn(),
}));

let db: ApiDatabase;
beforeAll(() => {
  const connected = connectPostgres(process.env.DATABASE_URL);
  if (!connected) throw new Error('No test database');
  db = connected;
});
afterAll(() => closePostgres());
beforeEach(() => {
  state.ids.clear();
  vi.clearAllMocks();
  state.generate.mockReset();
});

const input = { message: 'Send the exact update.' };
const toolInput = { sendTelegramMessage: input, payInvoice: { amount: 125 } };
const usage = { inputTokens: 50, outputTokens: 10, totalTokens: 60 };

function proposeThenAnswer(
  status: 'executed' | 'rejected',
  enabled: boolean,
  toolName: keyof typeof toolInput,
) {
  state.generate.mockImplementationOnce(async ({ tools }: { tools: ToolSet }) => {
    const input = toolInput[toolName];
    const output = await tools[toolName].execute?.(input, {
      toolCallId: 'draft',
      messages: [],
    });
    expect(output).toMatchObject(
      enabled ? { status: 'awaiting_approval' } : { messageId: 'provider-receipt' },
    );
    return {
      text: '',
      usage,
      totalUsage: usage,
      response: { messages: [{ role: 'tool', content: JSON.stringify(output) }] },
      steps: [
        {
          toolCalls: [{ toolName, input }],
          toolResults: [{ toolName, output }],
        },
      ],
    };
  });
  state.generate.mockImplementationOnce(
    async (request: { tools?: ToolSet; messages: unknown[] }) => {
      if (enabled) expect(request.tools).toBeUndefined();
      expect(JSON.stringify(request.messages)).toContain(
        status === 'executed' || !enabled ? 'provider-receipt' : 'rejected',
      );
      return {
        text: status === 'executed' ? 'Your message was sent.' : 'The draft was rejected.',
        usage,
        steps: [{ toolCalls: [], toolResults: [] }],
      };
    },
  );
}

const modes = [
  [false, 'sendTelegramMessage'],
  [false, 'payInvoice'],
  [true, 'sendTelegramMessage'],
  [true, 'payInvoice'],
] as const;

it.each(modes)(
  'uses the setting (%s) for %s in a durable work session',
  async (enabled, toolName) => {
    const dispatched = toolName === 'payInvoice' ? state.pay : state.send;
    const owner = randomUUID();
    const agent = await createAgent(db, {
      character: TEST_CHARACTER,
      identity: { source: 'oxy', oxyAccountId: randomUUID() },
      authorOxyUserId: owner,
      ownerOxyAccountId: owner,
      tagline: 'test',
      description: 'test',
      category: 'research',
      price: 0,
      access: 'private',
      scheduleInterval: 60,
    });
    expect(await readAgentApprovalSetting(db, agent.id, owner)).toEqual({ enabled: false });
    expect(await updateAgentApprovalSetting(db, agent.id, randomUUID(), true)).toBeNull();
    expect(await updateAgentApprovalSetting(db, agent.id, owner, enabled)).toEqual({ enabled });
    const conversationId = randomUUID();
    await createConversation(db, {
      oxyUserId: owner,
      agentId: agent.id,
      conversationId,
      title: 'Work',
      source: 'app',
    });
    const workId = randomUUID();
    const session = await createAgentSession(db, {
      oxyUserId: owner,
      agentId: agent.id,
      conversationId,
      task: 'Send an update.',
      status: 'queued',
      workItemId: workId,
    });
    await db.insert(agentWorkItems).values({
      id: workId,
      rootId: workId,
      agentId: agent.id,
      ownerAccountId: owner,
      sessionId: session.id,
      kind: 'heartbeat',
      status: 'running',
      objective: 'Send an update.',
      dueAt: new Date(),
    });
    proposeThenAnswer('executed', enabled, toolName);

    if (!enabled) {
      expect(await runAgentSession(session.id)).toBe('ran');
      expect(await findOriginApproval(db, owner, 'work', workId)).toBeNull();
      expect(dispatched).toHaveBeenCalledTimes(1);
      return;
    }

    expect(await runAgentSession(session.id)).toBe('skipped');
    expect(await runAgentSession(session.id)).toBe('skipped');
    expect(await findAgentSessionById(db, session.id)).toMatchObject({ status: 'running' });
    expect(state.generate).toHaveBeenCalledTimes(1);
    expect(dispatched).not.toHaveBeenCalled();

    const draft = await findOriginApproval(db, owner, 'work', workId);
    expect(draft).toMatchObject({
      status: 'pending',
      sessionId: session.id,
      parkedAt: expect.any(Date),
    });
    if (!draft) throw new Error('Expected the persisted draft');
    state.ids.add(draft.id);
    await updateAgentApprovalSetting(db, agent.id, owner, false);
    expect(dispatched).not.toHaveBeenCalled();
    await decideActionApproval(db, owner, draft.id, 'approved');
    await wakeActionApprovals();
    await wakeActionApprovals();
    expect(await findAgentSessionById(db, session.id)).toMatchObject({
      status: 'completed',
      result: 'Your message was sent.',
    });
    expect(state.generate).toHaveBeenCalledTimes(2);
    expect(dispatched).toHaveBeenCalledTimes(1);
  },
);

it.each(modes)('uses the setting (%s) for %s in a standing routine', async (enabled, toolName) => {
  const dispatched = toolName === 'payInvoice' ? state.pay : state.send;
  const owner = randomUUID();
  const agent = await createAgent(db, {
    character: TEST_CHARACTER,
    identity: { source: 'oxy', oxyAccountId: randomUUID() },
    authorOxyUserId: owner,
    ownerOxyAccountId: owner,
    tagline: 'test',
    description: 'test',
    category: 'research',
    price: 0,
    access: 'private',
  });
  await db.update(agents).set({ taskAuthority: 'standing' }).where(eq(agents.id, agent.id));
  const resource = {
    appId: 'test',
    effectiveAccountId: owner,
    resourceType: 'account',
    resourceId: owner,
  };
  const definition = await createAutomationDefinition(db, {
    ownerAccountId: owner,
    objective: 'Send an update.',
    triggerKind: 'schedule',
    scheduleCron: '0 12 * * *',
    scheduleTimezone: 'UTC',
    actorMode: 'fixed',
    fixedAgentId: agent.id,
    eligibleAgentIds: [],
    executionMode: 'execute',
    actions: [],
    resources: [],
    inputs: {},
    dataFlow: { sources: [], destinations: [] },
    maximumAutonomy: 'autonomous',
    limits: [],
    enabled: true,
  });
  const data = {
    runId: randomUUID(),
    automationId: definition.id,
    userId: owner,
    creditReservation: {
      userId: owner,
      creditsReserved: 5,
      initialFreeCredits: 5,
      initialPaidCredits: 0,
      grantKind: 'free_allowance' as const,
    },
  };
  await db.transaction((tx) =>
    claimAutomationRunPlan({
      db: tx,
      runId: data.runId,
      automationId: data.automationId,
      requesterAccountId: owner,
      triggerEventId: 'occurrence-1',
      actorType: 'alia',
      creditReservation: data.creditReservation,
      stages: [
        {
          stage: 0,
          selectedAgentId: agent.id,
          selectedActorAccountId: owner,
          resource,
          taskInput: {
            objective: 'Send an update.',
            trigger: { type: 'schedule' },
            inputs: {},
            actions: [],
            receivePreviousResult: false,
          },
          actions: [],
        },
      ],
    }),
  );
  await updateAgentApprovalSetting(db, agent.id, owner, enabled);
  proposeThenAnswer(enabled ? 'rejected' : 'executed', enabled, toolName);
  if (!enabled) {
    expect(await runAliaTask(data, { finalAttempt: true })).toBe('completed');
    expect(await findOriginApproval(db, owner, 'routine', data.runId)).toBeNull();
    expect(dispatched).toHaveBeenCalledTimes(1);
    return;
  }

  expect(await runAliaTask(data, { finalAttempt: true })).toBe('skipped');
  expect(await runAliaTask(data, { finalAttempt: true })).toBe('skipped');
  expect(state.generate).toHaveBeenCalledTimes(1);
  expect(state.finalize).not.toHaveBeenCalled();
  expect(dispatched).not.toHaveBeenCalled();
  const draft = await findOriginApproval(db, owner, 'routine', data.runId);
  expect(draft).toMatchObject({ status: 'pending', parkedAt: expect.any(Date) });

  if (!draft) throw new Error('Expected the persisted draft');
  state.ids.add(draft.id);
  await decideActionApproval(db, owner, draft.id, 'rejected');
  await wakeActionApprovals();
  await wakeActionApprovals();
  expect(await findAutomationRunById(db, data.runId)).toMatchObject({ status: 'failed' });
  expect(state.generate).toHaveBeenCalledTimes(2);
  expect(dispatched).not.toHaveBeenCalled();
  expect(state.finalize).toHaveBeenCalledTimes(1);
});

it.each(['approved', 'rejected', 'expired'] as const)(
  'reports a Telegram draft that was %s to its original channel once',
  async (decision) => {
    const owner = randomUUID();
    state.linkedOwner = owner;
    const agent = await createAgent(db, {
      character: TEST_CHARACTER,
      identity: { source: 'oxy', oxyAccountId: randomUUID() },
      authorOxyUserId: owner,
      ownerOxyAccountId: owner,
      tagline: 'test',
      description: 'test',
      category: 'research',
      price: 0,
      access: 'private',
    });
    const conversationId = 'telegram:123:456';
    await createConversation(db, {
      oxyUserId: owner,
      agentId: agent.id,
      conversationId,
      title: 'Telegram',
      source: 'telegram',
    });
    await updateAgentApprovalSetting(db, agent.id, owner, true);
    const gate = new ActionApprovalGate({
      oxyUserId: owner,
      agentId: agent.id,
      conversationId,
      origin: 'chat',
      originId: randomUUID(),
      replyChannel: { kind: 'gemie_bot', platform: 'telegram', identityId: 'telegram-link' },
    });
    const { ToolPipeline } = await import('../../tool-pipeline.js');
    const { tools } = await ToolPipeline.forUser({
      agent: { _id: agent.id },
      approvalGate: gate,
    } as Parameters<typeof ToolPipeline.forUser>[0]);
    expect(
      await tools.sendTelegramMessage.execute?.(input, { toolCallId: 'draft', messages: [] }),
    ).toMatchObject({ status: 'awaiting_approval' });
    const draft = gate.current;
    if (!draft) throw new Error('Expected the persisted Telegram draft');
    state.ids.add(draft.id);
    await gate.park();
    await decideActionApproval(
      db,
      owner,
      draft.id,
      decision === 'rejected' ? 'rejected' : 'approved',
      decision === 'expired' ? draft.expiresAt : undefined,
    );
    await wakeActionApprovals();
    await wakeActionApprovals();
    expect((await getActionApproval(db, owner, draft.id))?.status).toBe(
      decision === 'approved' ? 'executed' : decision,
    );
    expect(state.send).toHaveBeenCalledTimes(decision === 'approved' ? 1 : 0);
    expect(state.relay).toHaveBeenCalledExactlyOnceWith({
      agentId: agent.id,
      conversationId,
      text: expect.stringContaining(decision),
    });
  },
);
