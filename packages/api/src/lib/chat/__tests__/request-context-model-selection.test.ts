import { ALIA_GEMIE_ID } from '../../../domain/alia-gemie.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Where an agent opens (ADR 0021) is `app-confined-agents.test.ts`'s subject, not this file's.
// A turn that names no gemie is Alia's: her row, as migration 0135 seeds it.
vi.mock('../../alia-gemie.js', async () => {
  const { aliaGemie } = await import('../../../__tests__/support/gemies.js');
  return { loadAliaGemie: async () => aliaGemie(), clearAliaGemieCache: () => undefined };
});
vi.mock('../../agent-availability.js', () => ({ agentOpensOn: async () => 'reachable' }));
vi.mock('@oxy.so/core/server', async () => {
  const { createRequire } = await import('node:module');
  return createRequire(import.meta.url)('@oxy.so/core/server') as Record<string, unknown>;
});
const { createOxyAliaMachineCredentialAuth, OXY_ALIA_RESOURCE_APPLICATION_ID } = await import(
  '@oxy.so/core/server'
);

/**
 * What a request's `model` becomes, measured on the REAL boundary (ADR 0012).
 *
 * This drives `buildChatRequestContext` itself and reads what it handed to the
 * resolver: a `publisher/model` goes to `resolveModel`, an absent one to the
 * person's default, and an unknown one is a 400 `model_not_found` before any
 * credit is held. Only the surroundings a request needs — the database,
 * credits, the catalogue-backed resolver — are replaced.
 */

const resolveModel = vi.fn();
const resolveDefaultModel = vi.fn();
const findAgentById = vi.fn();
const findMcpServerForUser = vi.fn();
const reserveCredits = vi.fn();
const refundReservation = vi.fn();

/**
 * What Oxy says when asked whether this caller may act as a bot account.
 *
 * `'denies'` is a VERDICT and `'unreachable'` is the absence of one, and until
 * this file could set them separately it could not tell them apart — every
 * private-agent case here ran with an unconfigured client, which is the
 * `unreachable` branch wearing the `denies` label. See the tests below.
 */
const oxy = vi.hoisted(() => ({ mode: 'denies' as 'grants' | 'denies' | 'unreachable' }));
const memory = vi.hoisted(() => ({
  findUserMemory: vi.fn(async (): Promise<unknown> => undefined),
  runBeforeChatHooks: vi.fn(async (): Promise<unknown> => null),
}));

vi.mock('@oxy.so/core', async () => {
  const actual = await vi.importActual<typeof import('@oxy.so/core')>('@oxy.so/core');
  return {
    ...actual,
    OxyServices: class {
      session = { setAccessToken: (token: string | null) => this.setTokens(token) };
      accounts = { get: (accountId: string) => this.getAccount(accountId) };
      setTokens(_token?: string | null): void {}
      async getAccount(accountId: string): Promise<unknown> {
        if (oxy.mode === 'unreachable') throw new Error('ECONNREFUSED api.oxy.so');
        return {
          accountId,
          parentAccountId: 'owner-account-1',
          kind: 'bot',
          relationship: oxy.mode === 'grants' ? 'owner' : 'none',
          account: { id: accountId, kind: 'bot' },
          callerMembership:
            oxy.mode === 'grants'
              ? { status: 'active', role: 'owner', permissions: ['account:act_as'] }
              : null,
        };
      }
    },
  };
});

vi.mock('../../chat-core.js', () => ({
  resolveModel: (...args: unknown[]) => resolveModel(...args),
  resolveDefaultModel: (...args: unknown[]) => resolveDefaultModel(...args),
  resolveFallbackModel: () => level('instant'),
}));
const fallbackBudget = vi.hoisted(() => ({ reserve: vi.fn() }));
vi.mock('../../credits-fallback.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  reserveFallbackCredits: (...args: unknown[]) => fallbackBudget.reserve(...args),
}));

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/memory/userMemoryRepository.js', () => ({
  findUserMemory: () => memory.findUserMemory(),
}));
vi.mock('../../../db/chat/conversationRepository.js', () => ({}));
vi.mock('../../../db/agents/skillRepository.js', () => ({
  findSkillPrompt: async () => undefined,
}));
vi.mock('../../../db/agents/agentRepository.js', () => ({
  findAgentById: (...args: unknown[]) => findAgentById(...args),
  // The turn's skill runtime asks which skills the agent carries; an agent with
  // none is the case every fixture here is about.
  findAgentSkills: async () => [],
}));
vi.mock('../../agent-identity.js', () => ({
  attachAgentIdentity: async (agent: Record<string, unknown>) => ({
    ...agent,
    name: 'Pepe',
    handle: 'pepe',
    avatar: null,
    authorName: null,
  }),
}));
vi.mock('../../../db/integrations/mcpServerRepository.js', () => ({
  findMcpServerForUser: (...args: unknown[]) => findMcpServerForUser(...args),
}));
vi.mock('../../user-credits-helpers.js', () => ({ getOrCreateUserCredits: async () => ({}) }));
vi.mock('../../credits-manager.js', () => ({
  reserveCredits: (...args: unknown[]) => reserveCredits(...args),
  // A SPY, not a stub. Every branch here that rejects a request after credits
  // were held has to give the credit back, and a stub cannot say whether it did.
  refundReservation: (...args: unknown[]) => refundReservation(...args),
  safeRefund: async () => undefined,
}));
vi.mock('../../plan-access.js', () => ({ getUserEntitlements: async () => null }));
const billingCapabilities = vi.hoisted(() => vi.fn());
vi.mock('../../account-billing-entitlements.js', () => ({
  readAccountBillingEntitlements: billingCapabilities,
}));
const external = vi.hoisted(() => ({ agents: new Set<string>(), lookups: 0 }));
vi.mock('../../external-agents/turn.js', () => ({
  isExternalAgent: async (id: string) => {
    external.lookups += 1;
    return external.agents.has(id);
  },
}));
const grants = vi.hoisted(() => ({
  person: vi.fn(async () => undefined),
  service: vi.fn(async () => undefined),
}));
vi.mock('../../product-credit-access', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readConfiguredProductCreditSnapshot: grants.person,
  readConfiguredProductCreditSnapshotForService: grants.service,
  productCreditSnapshotOrNone: async (read: () => Promise<unknown>) => read(),
}));
vi.mock('../../oxy.js', async () => {
  const { OxyServices } = await import('@oxy.so/core');
  const { fakeWithUser } = await import('../../../__tests__/mocks/oxy-user-client.js');
  const userClient = () => new OxyServices({ baseURL: 'https://api.oxy.test' });
  return { oxy: { withUser: fakeWithUser(userClient), users: { get: async () => null } } };
});
vi.mock('../../hooks/index.js', () => ({ runBeforeChatHooks: () => memory.runBeforeChatHooks() }));
const autonomy = vi.hoisted(() => ({ before: vi.fn(async () => null) }));
vi.mock('../../autonomy/runtime.js', () => ({ runAutonomyBeforeChat: autonomy.before }));
vi.mock('../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

/** The person's own ChatGPT computer (ADR 0047): connected, or not. */
const computer = vi.hoisted(() => ({ link: null as { agentId: string } | null }));
vi.mock('../../external-agents/chatgpt.js', () => ({
  chatgptComputerOf: async () => computer.link,
  runChatgptComputerTurn: async () => '',
}));

const { buildChatRequestContext } = await import('../request-context.js');
const { ModelNotFoundError } = await import('../../models/errors.js');

/** The one model the fake catalogue offers, and the person's default. */
const KNOWN = 'acme/chat-1';
/** What a request that names nothing runs on (ADR 0014). */
const DEFAULT = 'auto';
function hosted(id: string) {
  return {
    provider: 'kaana',
    publisher: 'acme',
    model: id.slice(5),
    modelId: id,
    keyConfig: { provider: 'kaana', modelId: id },
    oxyInferenceTarget: { kind: 'model', model: id },
    catalogue: {
      id,
      name: id,
      publisher: { id: 'acme', name: 'Acme' },
      reasoningEfforts: ['low', 'high'],
    },
    powerLevel: null,
  };
}
/** A power level, as `chat-core.ts` resolves one (ADR 0014). */
function level(slug: string) {
  return {
    provider: 'kaana',
    publisher: 'oxy',
    model: slug,
    modelId: slug,
    keyConfig: { provider: 'kaana', modelId: slug },
    oxyInferenceTarget: { kind: 'routingProfile', routingProfile: slug },
    catalogue: null,
    powerLevel: slug,
  };
}
const { clearAgentAccountVerdicts } = await import('../../agent-account.js');

interface Captured {
  status: number | null;
  body: { error?: { code?: string; message?: string; param?: string } } | null;
}

/** Drive the real function for one `model` value and capture what came back. */
async function run(
  model: string | undefined,
  options: {
    mcpServerId?: unknown;
    directUserId?: string;
    agentId?: unknown;
    serviceApp?: {
      appId: string;
      scopes: string[];
    };
    delegatedScopes?: string[];
    accessToken?: string;
    /** A streaming request: headers are already out, so a refusal is an SSE event. */
    sseSent?: boolean;
    assistantMessageId?: unknown;
    /** Any other body fields. */
    body?: Record<string, unknown>;
    machine?: boolean;
    /** A verified channel turn, carried by the integrations workload (`middleware/channel-auth.ts`). */
    channel?: { kind: 'gemie_bot' | 'account' | 'bot'; accountId: string; platform: string };
  } = {},
) {
  const captured: Captured = { status: null, body: null };
  const res = {
    status(code: number) {
      captured.status = code;
      return res;
    },
    json(body: Captured['body']) {
      captured.body = body;
      return res;
    },
  };
  const sse = { sent: options.sseSent === true, openEarly: vi.fn(), writeError: vi.fn() };
  const timer = setTimeout(() => undefined, 60_000);
  const req = {
    body: {
      messages: [{ role: 'user', content: 'hi' }],
      ...(model === undefined ? {} : { model }),
      ...('mcpServerId' in options ? { mcpServerId: options.mcpServerId } : {}),
      ...('assistantMessageId' in options
        ? { assistantMessageId: options.assistantMessageId }
        : {}),
      ...(options.body ?? {}),
    },
    ...(options.directUserId === undefined ? {} : { user: { id: options.directUserId } }),
    ...(options.serviceApp === undefined
      ? {}
      : {
          serviceApp: {
            ...options.serviceApp,
            appName: 'product',
            credentialId: 'credential-1',
            ownerAccountId: 'product-cost-centre',
            environment: 'production',
          },
        }),
    ...(options.delegatedScopes === undefined || options.directUserId === undefined
      ? {}
      : { serviceActingAs: { userId: options.directUserId, scopes: options.delegatedScopes } }),
    accessToken: options.accessToken ?? 'token-1',
    ...(options.channel === undefined
      ? {}
      : { channelContext: { ...options.channel, identityId: 'identity-1' } }),
  };
  if (options.channel !== undefined) Reflect.deleteProperty(req, 'accessToken');
  if (options.agentId !== undefined) {
    (req.body as Record<string, unknown>).agentId = options.agentId;
  }
  if (options.machine) {
    Reflect.deleteProperty(req, 'accessToken');
    Reflect.set(req, 'headers', { authorization: 'Bearer oxy_sk_machine_payer_fixture' });
    await createOxyAliaMachineCredentialAuth(
      {
        apps: {
          introspectAliaMachineCredential: async () => ({
            active: true,
            principal: {
              kind: 'machine',
              audience: OXY_ALIA_RESOURCE_APPLICATION_ID,
              applicationId: 'machine-app',
              credentialId: 'machine-credential',
              ownerAccountId: 'machine-payer',
              environment: 'production',
              scopes: ['alia:chat', 'inference:invoke'],
            },
          }),
        },
      },
      { environment: 'production' },
    )(req as never, res as never, () => undefined);
  }
  const ctx = await buildChatRequestContext(
    req as never,
    res as never,
    sse as never,
    timer as never,
  );
  clearTimeout(timer);
  return { ctx, captured, sse };
}

beforeEach(() => {
  vi.clearAllMocks();
  billingCapabilities.mockReset().mockResolvedValue({ features: { 'power-selector': true } });
  resolveModel.mockReset().mockImplementation(async (id: string) => {
    if (id !== KNOWN) throw new ModelNotFoundError(id);
    return hosted(id);
  });
  resolveDefaultModel.mockReturnValue(level(DEFAULT));
  findMcpServerForUser.mockResolvedValue(null);
  reserveCredits.mockResolvedValue({ reservationId: 'reservation-1' });
  fallbackBudget.reserve.mockResolvedValue(null);
  findAgentById.mockResolvedValue(null);
  external.agents.clear();
  oxy.mode = 'denies';
  clearAgentAccountVerdicts();
});

describe('a verified channel turn', () => {
  const channel = {
    serviceApp: { appId: 'gemies-integrations', scopes: [] },
    // A person linked to the system bot: their turns go to the default gemie, Alia.
    channel: { kind: 'bot' as const, accountId: 'owner-1', platform: 'discord' },
  };

  it('is paid from the channel account’s credits, never run unmetered', async () => {
    const { ctx, captured } = await run(KNOWN, channel);
    expect(captured.status).toBeNull();
    expect(reserveCredits).toHaveBeenCalledWith('owner-1', undefined, expect.anything());
    expect(ctx?.creditReservation).toEqual({ reservationId: 'reservation-1' });
  });

  it('reads that account’s product grants as a service: it has no bearer of its own', async () => {
    await run(KNOWN, channel);
    expect(grants.service).toHaveBeenCalledWith('owner-1');
    expect(grants.person).not.toHaveBeenCalled();
  });

  it('is refused when that account is out of credits', async () => {
    reserveCredits.mockResolvedValueOnce(null);
    const { ctx, captured } = await run(KNOWN, channel);
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
    expect(captured.body?.error).toMatchObject({ code: 'INSUFFICIENT_CREDITS' });
  });
});

describe('app-only machine turn boundary and payer', () => {
  it('forwards the canonical caller bearer and never reserves a user credit or chooses Alia as payer', async () => {
    const { ctx, captured } = await run(KNOWN, { machine: true });
    expect(captured.status).toBeNull();
    expect(ctx?.inferenceServiceToken).toBe('oxy_sk_machine_payer_fixture');
    expect(ctx?.isDirectUserSession).toBe(false);
    expect(ctx?.creditReservation).toBeNull();
    expect(ctx?.webSearch).toBe(false);
    expect(ctx?.linkedAgent?._id).toBe(ALIA_GEMIE_ID);
    expect(reserveCredits).not.toHaveBeenCalled();
    expect(findAgentById).not.toHaveBeenCalled();
    expect(findMcpServerForUser).not.toHaveBeenCalled();
  });
  it.each([
    'agentId',
    'conversationId',
    'mcpServerId',
    'skillIds',
    'tools',
    'deepResearch',
    'userId',
  ])('refuses personal/tool authority field %s before resolution', async (key) => {
    const { ctx, captured } = await run(KNOWN, {
      machine: true,
      body: { [key]: 'claimed-authority' },
    });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(403);
    expect(resolveModel).not.toHaveBeenCalled();
    expect(reserveCredits).not.toHaveBeenCalled();
  });
  it('does not grant the financial owner a local runtime', async () => {
    const { ctx, captured } = await run('local/owner/model', { machine: true });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(403);
    expect(resolveModel).not.toHaveBeenCalled();
  });
});

/**
 * The ENTRYPOINT half of "a turn names its agent".
 *
 * `lib/__tests__/turn-names-its-agent.test.ts` asserts that a prompt built WITH
 * an agent differs from one built without — but it hands the agent in directly,
 * so it stays green while nothing resolves one. Measured: disabling the
 * `body.agentId` read entirely left that file passing, which is the same shape
 * as the bug being replaced (a resolver that resolved nothing, with no symptom).
 *
 * So this drives the real `buildChatRequestContext` and reads what it put on
 * the context. It is the assertion that would have failed on the day
 * `findConversationAgentById` was pointed at the primary key.
 */
/** Private and published: listed, but only its owner may use it. */
const privateAgent = {
  _id: 'agent-2',
  identity: { source: 'oxy', oxyAccountId: 'oxy-bot-2' },
  isPublished: true,
  access: 'private',
  status: 'active',
  systemPrompt: 'p',
  featureGates: {},
};

describe('the turn resolves the agent it NAMED', () => {
  it('reads body.agentId and puts the agent on the context', async () => {
    findAgentById.mockResolvedValue({
      _id: 'agent-1',
      identity: { source: 'oxy', oxyAccountId: 'oxy-bot-1' },
      isPublished: true,
      // PUBLIC, which is what makes it reachable — being listed is a separate
      // question and stopped granting use.
      access: 'public',
      status: 'active',
      systemPrompt: 'p',
      featureGates: {},
    });

    const { ctx } = await run(undefined, { directUserId: 'user-1', agentId: 'agent-1' });

    expect(findAgentById).toHaveBeenCalledWith(expect.anything(), 'agent-1');
    expect(ctx?.linkedAgent?._id).toBe('agent-1');
    // Identity is attached on the way through, so the prompt can name it.
    expect(ctx?.linkedAgent?.name).toBe('Pepe');
  });

  it('resolves Alia’s gemie, and looks nothing up, when the turn named none', async () => {
    // The negative control. Without it the assertion above passes against a
    // context that attaches the named agent to every turn.
    const { ctx } = await run(undefined, { directUserId: 'user-1' });

    expect(findAgentById).not.toHaveBeenCalled();
    expect(ctx?.linkedAgent?._id).toBe(ALIA_GEMIE_ID);
  });

  it('refuses a PRIVATE agent Oxy says the caller has no standing in', async () => {
    /**
     * `body.agentId` is client input, and a private agent is reachable only
     * through ownership or a membership on its bot account. Published,
     * deliberately: being listed is not being usable.
     *
     * This case used to run with an UNCONFIGURED Oxy client and call the result
     * a denial — which is the `identity_unavailable` branch wearing the wrong
     * label, so the test agreed with the bug instead of testing it. Oxy answers
     * here, and answers no.
     */
    oxy.mode = 'denies';
    findAgentById.mockResolvedValue(privateAgent);

    const { ctx, captured } = await run(undefined, { directUserId: 'user-1', agentId: 'agent-2' });

    expect(findAgentById).toHaveBeenCalledWith(expect.anything(), 'agent-2');
    expect(ctx).toBeNull();
    expect(captured.status).toBe(404);
    expect(captured.body?.error).toMatchObject({
      code: 'agent_unavailable',
      param: 'agentId',
      message: 'The selected agent is unavailable.',
    });
    expect(refundReservation).toHaveBeenCalledWith({ reservationId: 'reservation-1' });
  });

  it('refuses an id that does not resolve with the same neutral error', async () => {
    findAgentById.mockResolvedValue(null);

    const { ctx, captured } = await run(undefined, {
      directUserId: 'user-1',
      agentId: 'agent-does-not-exist',
    });

    expect(ctx).toBeNull();
    expect(captured.status).toBe(404);
    expect(captured.body?.error).toMatchObject({
      code: 'agent_unavailable',
      param: 'agentId',
      message: 'The selected agent is unavailable.',
    });
    expect(refundReservation).toHaveBeenCalledTimes(1);
  });

  it('refuses a repository failure instead of converting it to no agent', async () => {
    findAgentById.mockRejectedValue(new Error('database unavailable'));

    const { ctx, captured } = await run(undefined, {
      directUserId: 'user-1',
      agentId: 'agent-1',
    });

    expect(ctx).toBeNull();
    expect(captured.status).toBe(503);
    expect(captured.body?.error).toMatchObject({
      code: 'AGENT_RESOLUTION_UNAVAILABLE',
      param: 'agentId',
    });
    expect(refundReservation).toHaveBeenCalledTimes(1);
  });

  it('grants a PRIVATE agent when Oxy says the caller may act as it — the control', async () => {
    // Without this, "the turn ran as ordinary Alia" would be true of a fixture
    // that can never grant anything, which is what the case above used to be.
    oxy.mode = 'grants';
    findAgentById.mockResolvedValue(privateAgent);

    const { ctx } = await run(undefined, { directUserId: 'user-1', agentId: 'agent-2' });

    expect(ctx?.linkedAgent?._id).toBe('agent-2');
  });
});

describe('a turn with an external agent costs nothing, so credits never refuse it (ADR 0030 §3)', () => {
  const agent = {
    _id: 'agent-ext',
    identity: { source: 'local', name: 'Claude Code · laptop', color: 'orange' },
    isPublished: false,
    access: 'private',
    status: 'active',
    systemPrompt: 'p',
    featureGates: {},
    ownerOxyAccountId: 'user-1',
  };
  const turn = () => run(undefined, { directUserId: 'user-1', agentId: 'agent-ext' });

  beforeEach(() => {
    findAgentById.mockResolvedValue(agent);
  });

  it('runs with no credits left: the 402 is not for it', async () => {
    external.agents.add('agent-ext');
    reserveCredits.mockResolvedValue(null);
    const { ctx, captured } = await turn();
    expect(captured.status).toBeNull();
    expect(ctx?.linkedAgent?._id).toBe('agent-ext');
  });

  it('runs when the credit authority cannot be asked, instead of "credits are unavailable"', async () => {
    external.agents.add('agent-ext');
    const { ProductCreditAuthorityUnavailableError } = await import(
      '../../product-credit-access.js'
    );
    reserveCredits.mockRejectedValue(
      new ProductCreditAuthorityUnavailableError(new Error('oxy is down')),
    );
    const { ctx, captured } = await turn();
    expect(captured.status).toBeNull();
    expect(ctx).not.toBeNull();
  });

  it('is not the exemption of every named agent: the same turn with an ordinary agent is refused', async () => {
    reserveCredits.mockResolvedValue(null);
    const { ctx, captured } = await turn();
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
    expect(captured.body?.error).toMatchObject({ code: 'INSUFFICIENT_CREDITS' });
  });

  it('looks nothing up for a turn whose agent is not a local gemie', async () => {
    findAgentById.mockResolvedValue({
      ...agent,
      identity: { source: 'oxy', oxyAccountId: 'oxy-bot-1' },
    });
    external.lookups = 0;
    await turn();
    expect(external.lookups).toBe(0);
  });

  it('is not the exemption of a channel turn: only a person’s own session reaches an external agent', async () => {
    external.agents.add('agent-ext');
    reserveCredits.mockResolvedValue(null);
    const { captured } = await run(undefined, {
      agentId: 'agent-ext',
      serviceApp: { appId: 'gemies-integrations', scopes: [] },
      channel: { kind: 'bot', accountId: 'owner-1', platform: 'discord' },
    });
    expect(captured.status).toBe(402);
  });
});

describe('agentId is an exact fail-closed selector', () => {
  it('rejects malformed ids before lookup or credit reservation', async () => {
    for (const agentId of ['', '   ', ' agent-1', 'agent-1 ', 42, null]) {
      const { ctx, captured } = await run(undefined, { directUserId: 'user-1', agentId });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error).toMatchObject({ code: 'invalid_agent_id', param: 'agentId' });
    }
    expect(findAgentById).not.toHaveBeenCalled();
    expect(reserveCredits).not.toHaveBeenCalled();
  });

  it('never lets a product token pay for an agent turn (ADR 0020 §4)', async () => {
    findAgentById.mockResolvedValue({ ...privateAgent, access: 'public' });

    const { ctx, captured } = await run(undefined, {
      directUserId: 'user-1',
      agentId: 'agent-2',
      serviceApp: { appId: 'homiio-app-id', scopes: ['inference:invoke'] },
      delegatedScopes: ['inference:invoke'],
      accessToken: 'verified-homiio-service-token',
    });

    expect(captured.status).toBeNull();
    expect(ctx?.linkedAgent?._id).toBe('agent-2');
    expect(ctx?.inferenceServiceToken).toBeUndefined();
  });
});

/**
 * An identity failure is REFUSED, never answered by somebody else.
 *
 * The second, independent cause of the symptom `#453` fixed. The client keeps
 * rendering the agent's name and colour around the reply — `[username].tsx`
 * draws the header from the thread, not from the turn — so substituting Alia
 * tells the person they are talking to Claudio while Alia answers.
 *
 * It was INTERMITTENT, which is what made it nearly unreportable. A positive
 * verdict is cached five minutes and separately per ECS task, so the collapse
 * only bit on the first turn after that expired. A person lives it as "sometimes
 * it forgets who it is".
 *
 * "Oxy could not be asked" remains retryable and distinct from the neutral
 * unavailable result, but both stop before any model can substitute Alia.
 */
describe('a turn naming an agent Oxy could not be asked about', () => {
  it('answers the refusal instead of substituting Alia', async () => {
    oxy.mode = 'unreachable';
    findAgentById.mockResolvedValue(privateAgent);

    const { ctx, captured } = await run(undefined, { directUserId: 'user-1', agentId: 'agent-2' });

    expect(ctx).toBeNull();
    expect(captured.status).toBe(502);
    expect(captured.body?.error?.code).toBe('IDENTITY_UNAVAILABLE');
    expect(captured.body?.error?.param).toBe('agentId');
  });

  it('gives the credit back', async () => {
    // The reservation DEBITS on the way in, so an exit that neither charges nor
    // refunds silently costs the person a credit. It is the first thing that
    // breaks on a new early-return branch.
    oxy.mode = 'unreachable';
    findAgentById.mockResolvedValue(privateAgent);

    await run(undefined, { directUserId: 'user-1', agentId: 'agent-2' });

    expect(refundReservation).toHaveBeenCalledTimes(1);
    expect(refundReservation).toHaveBeenCalledWith({ reservationId: 'reservation-1' });
  });

  it('leaves a turn that named NO agent alone', async () => {
    // The blast-radius control: an Oxy outage must not refuse ordinary chat.
    oxy.mode = 'unreachable';

    const { ctx, captured } = await run(undefined, { directUserId: 'user-1' });

    expect(ctx).not.toBeNull();
    expect(captured.status).toBeNull();
    expect(refundReservation).not.toHaveBeenCalled();
  });

  it('writes the refusal as an SSE event once the stream has opened', async () => {
    // `sse.openEarly()` fires before any of this work, so on a streaming
    // request the status line is already gone. The refusal has to travel as an
    // error EVENT — the same shape every other gate here uses — or the client
    // waits out the timeout on a stream that will never produce a token.
    oxy.mode = 'unreachable';
    findAgentById.mockResolvedValue(privateAgent);

    const { ctx, captured, sse } = await run(undefined, {
      directUserId: 'user-1',
      agentId: 'agent-2',
      sseSent: true,
    });

    expect(ctx).toBeNull();
    expect(captured.status).toBeNull();
    expect(sse.writeError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'IDENTITY_UNAVAILABLE' }),
    );
    expect(refundReservation).toHaveBeenCalledTimes(1);
  });

  it('leaves a PUBLIC agent alone, because Oxy is never asked about one', async () => {
    // `canReachAgent` short-circuits on public-and-active before any round trip,
    // so an outage cannot touch these turns at all.
    oxy.mode = 'unreachable';
    findAgentById.mockResolvedValue({ ...privateAgent, _id: 'agent-1', access: 'public' });

    const { ctx, captured } = await run(undefined, { directUserId: 'user-1', agentId: 'agent-1' });

    expect(captured.status).toBeNull();
    expect(ctx?.linkedAgent?._id).toBe('agent-1');
  });
});

describe('one MCP connector can be selected for one direct-user turn', () => {
  it('keeps omission as the legacy all-connectors path and null as explicit none', async () => {
    const omitted = await run(undefined);
    const none = await run(undefined, { mcpServerId: null });

    expect(omitted.ctx?.mcpServerId).toBeUndefined();
    expect(none.ctx?.mcpServerId).toBeNull();
    expect(findMcpServerForUser).not.toHaveBeenCalled();
  });

  it('accepts only an owned, connected connector', async () => {
    findMcpServerForUser.mockResolvedValue({ id: 'server-1', status: 'running' });

    const { ctx, captured } = await run(undefined, {
      mcpServerId: 'server-1',
      directUserId: 'user-1',
    });

    expect(captured.status).toBeNull();
    expect(ctx?.mcpServerId).toBe('server-1');
    expect(findMcpServerForUser).toHaveBeenCalledWith({}, 'server-1', 'user-1');
  });

  it('returns one neutral refusal for a missing, foreign or disconnected connector', async () => {
    for (const row of [
      null,
      { id: 'server-1', status: 'error' },
      { id: 'server-1', status: 'installed' },
    ]) {
      findMcpServerForUser.mockResolvedValueOnce(row);
      const { ctx, captured } = await run(undefined, {
        mcpServerId: 'server-1',
        directUserId: 'user-1',
      });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error).toMatchObject({
        code: 'mcp_server_unavailable',
        param: 'mcpServerId',
        message: 'The selected connector is unavailable.',
      });
    }
  });

  it('rejects malformed ids and never permits a service caller to select a user connector', async () => {
    const malformed = await run(undefined, { mcpServerId: 42, directUserId: 'user-1' });
    expect(malformed.ctx).toBeNull();
    expect(malformed.captured.body?.error?.code).toBe('invalid_mcp_server_id');

    const service = await run(undefined, {
      mcpServerId: 'server-1',
      directUserId: 'user-1',
      serviceApp: { appId: 'homiio-app-id', scopes: ['inference:invoke'] },
      delegatedScopes: ['inference:invoke'],
    });
    expect(service.ctx).toBeNull();
    expect(service.captured.body?.error?.code).toBe('mcp_server_unavailable');
    expect(findMcpServerForUser).not.toHaveBeenCalled();
  });
});

describe('a hosted turn runs on a real catalogue model', () => {
  it('resolves a named publisher/model exactly', async () => {
    const { ctx } = await run(KNOWN, { directUserId: 'user-1' });
    expect(resolveModel).toHaveBeenCalledWith(KNOWN);
    expect(resolveDefaultModel).not.toHaveBeenCalled();
    expect(ctx?.modelId).toBe(KNOWN);
    expect(ctx?.requestedModel).toBe(KNOWN);
    expect(ctx?.surface).toBe('chat');
  });

  it('runs the auto power level when the request names no model', async () => {
    const { ctx } = await run(undefined, { directUserId: 'user-1' });
    expect(resolveDefaultModel).toHaveBeenCalledWith();
    expect(resolveModel).not.toHaveBeenCalled();
    expect(ctx?.modelId).toBe(DEFAULT);
    // What the caller asked for is recorded as the default it resolved to.
    expect(ctx?.requestedModel).toBe(DEFAULT);
  });

  it('refuses an unknown model as 400 model_not_found, before any credit is held', async () => {
    const { ctx, captured } = await run('nobody/no-such-model', { directUserId: 'user-1' });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(400);
    expect(captured.body?.error).toMatchObject({ code: 'model_not_found', param: 'model' });
    expect(reserveCredits).not.toHaveBeenCalled();
  });

  it('refuses a model that is not a string', async () => {
    const { ctx, captured } = await run(undefined, { body: { model: 42 } });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(400);
    expect(captured.body?.error?.param).toBe('model');
  });

  it('takes deep research only from body.deepResearch', async () => {
    expect((await run(KNOWN)).ctx?.deepResearch).toBeUndefined();
    expect((await run(KNOWN, { body: { deepResearch: true } })).ctx?.deepResearch).toBe(true);
  });

  it('reads the prompt surface from body.surface and refuses an unknown one', async () => {
    expect((await run(KNOWN, { body: { surface: 'chat' } })).ctx?.surface).toBe('chat');
    const refused = await run(KNOWN, { body: { surface: 'nope' } });
    expect(refused.ctx).toBeNull();
    expect(refused.captured.body?.error?.param).toBe('surface');
  });
});

describe('reasoningEffort is validated against the model', () => {
  it('accepts a level the model declares', async () => {
    const { ctx } = await run(KNOWN, { directUserId: 'paid', body: { reasoningEffort: 'high' } });
    expect(ctx?.reasoningEffort).toBe('high');
  });

  it('is null when the request asks for none', async () => {
    expect((await run(KNOWN)).ctx?.reasoningEffort).toBeNull();
  });

  it.each(['medium', 'max', 'instant', 7])(
    'refuses %p, which the model does not declare',
    async (level) => {
      const { ctx, captured } = await run(KNOWN, {
        directUserId: 'paid',
        body: { reasoningEffort: level },
      });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error).toMatchObject({
        code: 'invalid_reasoning_effort',
        param: 'reasoningEffort',
      });
    },
  );

  it('accepts any effort on a power level: the level has no catalogue entry, Oxy filters its models', async () => {
    resolveModel.mockResolvedValueOnce(level('high'));
    billingCapabilities.mockResolvedValue({ features: { 'power-selector': true } });
    const { ctx } = await run('high', {
      directUserId: 'paid',
      body: { reasoningEffort: 'medium' },
    });
    expect(ctx?.modelId).toBe('high');
    expect(ctx?.reasoningEffort).toBe('medium');
  });

  it('still refuses an effort outside the vocabulary on a power level', async () => {
    resolveModel.mockResolvedValueOnce(level('high'));
    const { ctx, captured } = await run('high', { body: { reasoningEffort: 'max' } });
    expect(ctx).toBeNull();
    expect(captured.body?.error).toMatchObject({ code: 'invalid_reasoning_effort' });
  });

  it('ignores the retired thinkingMode flag', async () => {
    expect((await run(KNOWN, { body: { thinkingMode: true } })).ctx?.reasoningEffort).toBeNull();
  });
});

describe('fallbackPolicy is refused, because this API cannot carry it', () => {
  /**
   * The public Oxy inference request has no fallback, substitution or route
   * field, and the contract's `authorizedRoutes` is Oxy's own envelope to
   * Kaana (ADR 0017) — resolved from the application's routing policy, never
   * set by a caller. `request-context.ts` used to accept the parameter and hand
   * it to a resolver that ignored it: a silent no-op behind an accepted field.
   */
  async function send(body: Record<string, unknown>, sseSent = false) {
    const captured: Captured = { status: null, body: null };
    const res = {
      status(code: number) {
        captured.status = code;
        return res;
      },
      json(value: Captured['body']) {
        captured.body = value;
        return res;
      },
    };
    const sse = { sent: sseSent, openEarly: vi.fn(), writeError: vi.fn() };
    const timer = setTimeout(() => undefined, 60_000);
    const ctx = await buildChatRequestContext(
      { body: { messages: [{ role: 'user', content: 'hi' }], model: KNOWN, ...body } } as never,
      res as never,
      sse as never,
      timer as never,
    );
    clearTimeout(timer);
    return { ctx, captured, sse };
  }

  it('answers 400 invalid_request naming the parameter, before any resolution', async () => {
    const { ctx, captured } = await send({ fallbackPolicy: 'no-fallback' });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(400);
    expect(captured.body?.error).toMatchObject({
      type: 'invalid_request_error',
      code: 'invalid_request',
      param: 'fallbackPolicy',
    });
    expect(captured.body?.error?.message).toContain('decided by Oxy');
    // Nothing was resolved and nothing was reserved: the refusal is upstream of both.
    expect(resolveModel).not.toHaveBeenCalled();
    expect(reserveCredits).not.toHaveBeenCalled();
  });

  it('refuses a VALID-looking value too: the parameter, not its spelling, is what is wrong', async () => {
    // The discriminator against the old behaviour, which accepted the three
    // preset names and refused only a mistyped one.
    for (const value of ['cross-model', 'same-model-only', 'no-fallback']) {
      vi.clearAllMocks();
      const { captured } = await send({ fallbackPolicy: value });
      expect(captured.status, value).toBe(400);
      expect(captured.body?.error?.code, value).toBe('invalid_request');
      expect(resolveModel, value).not.toHaveBeenCalled();
    }
  });

  it('refuses the wire spelling GET /catalogue documents, fallback_policy', async () => {
    const { captured } = await send({ fallback_policy: 'cross-model' });
    expect(captured.status).toBe(400);
    expect(captured.body?.error).toMatchObject({
      code: 'invalid_request',
      param: 'fallback_policy',
    });
  });

  it('writes the refusal as an SSE error once headers are out', async () => {
    const { ctx, captured, sse } = await send({ fallbackPolicy: 'no-fallback' }, true);
    expect(ctx).toBeNull();
    expect(captured.status).toBeNull();
    expect(sse.writeError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'invalid_request', param: 'fallbackPolicy' }),
    );
  });

  it('still admits a request that names no policy — the control', async () => {
    const { ctx, captured } = await send({});
    expect(captured.status).toBeNull();
    expect(ctx).not.toBeNull();
    expect(resolveModel).toHaveBeenCalled();
  });
});

describe('a refusal names the thing the caller got wrong', () => {
  it('redacts a credential a caller pasted into the model field', async () => {
    /**
     * The echo is the caller's own text, which is what makes the refusal
     * actionable — and a caller misconfiguring an OpenAI-compatible client can
     * paste a key into the wrong field. `redactUnsafeDetail` is what covers
     * that, and it is applied here for the same reason `UnregisteredModelError`
     * applies it: the absolute half of the sanitiser survives even where route
     * concealment is deliberately not run.
     */
    const key = `sk-proj-${'a1B2c3D4e5'.repeat(5)}`;
    const { captured } = await run(`${key}/some-model`);
    expect(captured.status).toBe(400);
    expect(captured.body?.error?.message).not.toContain(key);
    // The control: the message DOES echo an ordinary value, or this would pass
    // for a message that says nothing at all.
    const ordinary = await run('nobody/no-such-model');
    expect(ordinary.captured.body?.error?.message).toContain('nobody/no-such-model');
  });
});

describe('the reply is stored under the id the client drew it with', () => {
  it('puts the assistantMessageId on the context for the saver', async () => {
    const { ctx } = await run(undefined, { assistantMessageId: 'a-1' });
    expect(ctx?.assistantMessageId).toBe('a-1');
  });

  it('leaves it undefined when the client sent none', async () => {
    const { ctx } = await run(undefined);
    expect(ctx).not.toBeNull();
    expect(ctx?.assistantMessageId).toBeUndefined();
  });

  it.each([[''], [42], ['x'.repeat(129)]])(
    'refuses %j before any credit is reserved, rather than store the reply under a name the client lacks',
    async (assistantMessageId) => {
      const { ctx, captured } = await run(undefined, { assistantMessageId });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error?.param).toBe('assistantMessageId');
      expect(reserveCredits).not.toHaveBeenCalled();
    },
  );
});

/**
 * Dia-style "personalization off" for one turn: no memory profile, no recall. The tools and the
 * prompt read `ctx.personalization` (`tool-pipeline.test.ts`, `system-prompt-builder` tests).
 */
describe('personalization', () => {
  it('is on when absent, and reads the person’s profile and what was learned about them', async () => {
    autonomy.before.mockClear();
    const { ctx } = await run(undefined, { directUserId: 'user-1' });
    expect(ctx?.personalization).toBe(true);
    expect(memory.findUserMemory).toHaveBeenCalled();
    expect(autonomy.before).toHaveBeenCalled();
  });

  it('`false` reads no memory profile, and none of what was learned about them', async () => {
    autonomy.before.mockClear();
    const { ctx } = await run(undefined, {
      directUserId: 'user-1',
      body: { personalization: false },
    });
    expect(ctx?.personalization).toBe(false);
    expect(ctx?.userMemory).toBeNull();
    expect(memory.findUserMemory).not.toHaveBeenCalled();
    expect(autonomy.before).not.toHaveBeenCalled();
  });

  it.each([['false'], [0], [null], [{}]])(
    'refuses %j before anything is reserved',
    async (value) => {
      const { ctx, captured } = await run(undefined, {
        directUserId: 'user-1',
        body: { personalization: value },
      });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error).toMatchObject({
        param: 'personalization',
        code: 'invalid_request',
      });
      expect(reserveCredits).not.toHaveBeenCalled();
    },
  );
});

/** OpenAI's `tool_choice: "none"`: a turn that may only answer in words (a sample phrase). */
describe('tool_choice', () => {
  it('offers the turn’s tools when absent or "auto"', async () => {
    expect((await run(undefined, { directUserId: 'user-1' })).ctx?.toolsEnabled).toBe(true);
    const auto = await run(undefined, { directUserId: 'user-1', body: { tool_choice: 'auto' } });
    expect(auto.ctx?.toolsEnabled).toBe(true);
  });

  it('"none" offers no tool', async () => {
    const { ctx } = await run(undefined, { directUserId: 'user-1', body: { tool_choice: 'none' } });
    expect(ctx?.toolsEnabled).toBe(false);
  });

  it.each([['required'], [{ type: 'function', function: { name: 'x' } }], [0]])(
    'refuses %j before anything is reserved',
    async (value) => {
      const { ctx, captured } = await run(undefined, {
        directUserId: 'user-1',
        body: { tool_choice: value },
      });
      expect(ctx).toBeNull();
      expect(captured.status).toBe(400);
      expect(captured.body?.error).toMatchObject({ param: 'tool_choice', code: 'invalid_request' });
      expect(reserveCredits).not.toHaveBeenCalled();
    },
  );
});

describe('host tools that await their result', () => {
  const host = {
    app: 'astro',
    version: 1,
    tools: [
      {
        name: 'read_tab',
        description: 'The text of the open tab.',
        inputSchema: { type: 'object' },
        awaitsResult: true,
      },
    ],
  };
  const turnId = '6f1c2d3e-4b5a-4c6d-8e7f-001122334455';

  it('are admitted on a streamed person’s turn with a turn id', async () => {
    const { ctx, captured } = await run(undefined, {
      directUserId: 'user-1',
      body: { host, turnId, stream: true },
    });
    expect(captured.status).toBeNull();
    expect(ctx?.host?.tools[0]?.awaitsResult).toBe(true);
  });

  it.each([
    ['without a turn id', { directUserId: 'user-1', body: { host, stream: true } }],
    ['without a stream', { directUserId: 'user-1', body: { host, turnId } }],
    [
      'for a service acting for the person',
      {
        directUserId: 'user-1',
        serviceApp: { appId: 'product', scopes: ['alia:chat'] },
        delegatedScopes: ['alia:chat'],
        body: { host, turnId, stream: true },
      },
    ],
  ] as const)('are refused %s', async (_case, options) => {
    const { ctx, captured } = await run(undefined, options as Parameters<typeof run>[1]);
    expect(ctx).toBeNull();
    expect(captured.status).toBe(400);
    expect(captured.body?.error).toMatchObject({ param: 'host', code: 'invalid_host' });
    expect(reserveCredits).not.toHaveBeenCalled();
  });
});

/**
 * The person's own ChatGPT (ADR 0047): the routing matrix on the real boundary. A turn is handed
 * to their computer's model hop iff the switch is on, they selected `computer/chatgpt`, it is their
 * OWN interactive turn and the gemie is theirs. Everything else is a normal Kaana turn, and
 * the computer is never asked about.
 */
describe('the person’s own ChatGPT computer', () => {
  const COMPUTER = 'computer/chatgpt';
  const own = { directUserId: 'user-1' };
  const onFlag = (value: 'true' | 'false') => vi.stubEnv('GEMIES_CHATGPT_RELAY_ENABLED', value);

  beforeEach(() => {
    onFlag('true');
    computer.link = { agentId: 'gpt-1' };
  });

  it('routes their own interactive turn, reserving credits like any hosted turn', async () => {
    const { ctx } = await run(COMPUTER, own);
    expect(ctx?.resolved.keyConfig.computerChatgpt).toMatchObject({
      userId: 'user-1',
      agentId: 'gpt-1',
      state: { answeredByComputer: false, fellBack: false },
    });
    // The hosted model it falls back to, so the turn is reserved and recorded as that model.
    expect(ctx?.resolved.modelId).toBe(DEFAULT);
    expect(ctx?.requestedModel).toBe(DEFAULT);
    expect(reserveCredits).toHaveBeenCalledTimes(1);
    // Text only: no tool runs through it.
    expect(ctx?.toolsEnabled).toBe(false);
  });

  it('is a plain hosted turn when the switch is off: the model is unknown, as before', async () => {
    onFlag('false');
    const { ctx, captured } = await run(COMPUTER, own);
    expect(ctx).toBeNull();
    expect(captured.status).toBe(400);
    expect(captured.body?.error).toMatchObject({ code: 'model_not_found' });
  });

  it('answers with the notice path, not the computer, when it is offline or consent is off', async () => {
    computer.link = null;
    const { ctx } = await run(COMPUTER, own);
    expect(ctx?.resolved.keyConfig.computerChatgpt).toMatchObject({ agentId: null });
    expect(ctx?.resolved.modelId).toBe(DEFAULT);
  });

  it.each([
    [
      'a verified channel turn (a shared bot’s reply)',
      {
        serviceApp: { appId: 'gemies-integrations', scopes: [] },
        channel: { kind: 'bot' as const, accountId: 'user-1', platform: 'discord' },
      },
    ],
    [
      'a service acting for the person',
      {
        directUserId: 'user-1',
        serviceApp: { appId: 'product', scopes: ['alia:chat'] },
        delegatedScopes: ['alia:chat'],
      },
    ],
    ['a machine credential', { machine: true }],
    ['an anonymous caller', {}],
    ['deep research', { ...own, body: { deepResearch: true } }],
    ['a voice turn', { ...own, body: { responseMode: 'voice' } }],
  ] as const)('never routes %s', async (_case, options) => {
    const { ctx } = await run(COMPUTER, options as Parameters<typeof run>[1]);
    expect(ctx?.resolved.keyConfig.computerChatgpt).toBeUndefined();
    expect(ctx?.resolved.modelId).toBe(DEFAULT);
    expect(ctx?.toolsEnabled).not.toBe(false);
  });

  it('never routes another person’s gemie, and routes one the person owns', async () => {
    const agent = (ownerOxyAccountId: string) => ({
      _id: 'agent-1',
      identity: { source: 'oxy', oxyAccountId: 'oxy-bot-1' },
      ownerOxyAccountId,
      isPublished: true,
      access: 'public',
      status: 'active',
      systemPrompt: 'p',
      featureGates: {},
    });
    findAgentById.mockResolvedValue(agent('someone-else'));
    const theirs = await run(COMPUTER, { ...own, agentId: 'agent-1' });
    expect(theirs.ctx?.resolved.keyConfig.computerChatgpt).toBeUndefined();
    expect(theirs.ctx?.toolsEnabled).toBe(true);

    findAgentById.mockResolvedValue(agent('user-1'));
    const mine = await run(COMPUTER, { ...own, agentId: 'agent-1' });
    expect(mine.ctx?.resolved.keyConfig.computerChatgpt).toMatchObject({ userId: 'user-1' });
  });

  it('is not routed unless asked for: a power level or a catalogue model never reaches it', async () => {
    const level = await run('high', own);
    expect(level.ctx?.resolved.keyConfig.computerChatgpt).toBeUndefined();
    const known = await run(KNOWN, own);
    expect(known.ctx?.resolved.keyConfig.computerChatgpt).toBeUndefined();
    const none = await run(undefined, own);
    expect(none.ctx?.resolved.keyConfig.computerChatgpt).toBeUndefined();
  });
});

describe('out of credits: the platform-funded fallback', () => {
  const hold = { userId: 'u1', creditsReserved: 5, fallback: { day: '2026-12-03' } };
  const outOfCredits = () => {
    reserveCredits.mockResolvedValue(null);
    fallbackBudget.reserve.mockResolvedValue(hold);
  };

  it('answers a person’s own turn on the cheapest level, with tools paused, instead of a 402', async () => {
    outOfCredits();
    const { ctx, captured } = await run(KNOWN, {
      directUserId: 'u1',
      body: { deepResearch: true, webSearch: true, reasoningEffort: undefined, max_tokens: 99_999 },
    });
    expect(captured.status).toBeNull();
    expect(ctx).toMatchObject({
      creditsFallback: true,
      creditReservation: hold,
      toolsEnabled: false,
      webSearch: false,
      deepResearch: false,
      mcpServerId: null,
      reasoningEffort: null,
      resolved: { modelId: 'instant', powerLevel: 'instant' },
      modelId: 'instant',
    });
    expect(ctx?.body.max_tokens).toBeLessThanOrEqual(2048);
    expect(fallbackBudget.reserve).toHaveBeenCalledWith('u1', null);
  });

  it('is the ordinary 402 once today’s budget is spent', async () => {
    reserveCredits.mockResolvedValue(null);
    fallbackBudget.reserve.mockResolvedValue(null);
    const { ctx, captured } = await run(KNOWN, { directUserId: 'u1' });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
    expect(captured.body?.error).toMatchObject({ code: 'INSUFFICIENT_CREDITS' });
  });

  it('is the ordinary 402 when the budget cannot be read: never an unmetered turn', async () => {
    reserveCredits.mockResolvedValue(null);
    fallbackBudget.reserve.mockRejectedValue(new Error('db down'));
    const { ctx, captured } = await run(KNOWN, { directUserId: 'u1' });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
  });

  it('is never taken by a turn that did not run out: its own reservation stands', async () => {
    const { ctx } = await run(KNOWN, { directUserId: 'u1' });
    expect(ctx?.creditsFallback).toBe(false);
    expect(ctx?.toolsEnabled).toBe(true);
    expect(fallbackBudget.reserve).not.toHaveBeenCalled();
  });

  it('keeps the 402 for a spoken turn', async () => {
    outOfCredits();
    const { ctx, captured } = await run(KNOWN, {
      directUserId: 'u1',
      body: { responseMode: 'voice' },
    });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
    expect(fallbackBudget.reserve).not.toHaveBeenCalled();
  });

  it('keeps the 402 for a contact writing to someone’s connected account', async () => {
    outOfCredits();
    const { ctx, captured } = await run(KNOWN, {
      serviceApp: { appId: 'gemies-integrations', scopes: [] },
      channel: { kind: 'account', accountId: 'owner-1', platform: 'discord' },
    });
    expect(ctx).toBeNull();
    expect(captured.status).toBe(402);
    expect(fallbackBudget.reserve).not.toHaveBeenCalled();
  });
});

describe('manual power on a personal Alia turn', () => {
  it.each([true, false])(
    'applies the verified paid capability (%s) before billing and inference',
    async (paid) => {
      billingCapabilities.mockResolvedValue({ features: { 'power-selector': paid } });
      resolveModel.mockResolvedValue(level('high'));
      const { ctx } = await run('high', { directUserId: 'personal' });
      expect(billingCapabilities).toHaveBeenCalledWith('personal', 'token-1');
      expect(ctx?.requestedModel).toBe(paid ? 'high' : 'auto');
      expect(ctx?.resolved.oxyInferenceTarget).toEqual({
        kind: 'routingProfile',
        routingProfile: paid ? 'high' : 'auto',
      });
    },
  );
  it.each([
    [KNOWN, 'high'],
    ['auto', 'medium'],
    [undefined, 'low'],
  ])(
    'keeps an unpaid personal turn on Auto with model=%s and explicit effort=%s',
    async (model, reasoningEffort) => {
      billingCapabilities.mockResolvedValue({ features: { 'power-selector': false } });
      const { ctx } = await run(model, { directUserId: 'free', body: { reasoningEffort } });
      expect(ctx).toMatchObject({
        requestedModel: 'auto',
        reasoningEffort: null,
        resolved: { oxyInferenceTarget: { kind: 'routingProfile', routingProfile: 'auto' } },
      });
    },
  );
  it('defaults a guest and an unavailable entitlement to Auto', async () => {
    expect((await run('pro')).ctx?.requestedModel).toBe('auto');
    expect(billingCapabilities).not.toHaveBeenCalled();
    billingCapabilities.mockRejectedValue(new Error('temporarily unavailable'));
    expect((await run('pro', { directUserId: 'personal' })).ctx?.requestedModel).toBe('auto');
  });
  it('uses Auto for the retired personal Instant preference on every plan', async () => {
    expect((await run('instant', { directUserId: 'paid' })).ctx?.requestedModel).toBe('auto');
    expect(billingCapabilities).not.toHaveBeenCalled();
  });
  it('tells the person’s assistant by its row (`reach` `person`), never by the id that names it', async () => {
    const named = (reach: string) => ({
      _id: 'named-gemie',
      identity: { source: 'oxy', oxyAccountId: 'oxy-bot-1' },
      isPublished: true,
      access: 'public',
      status: 'active',
      systemPrompt: 'p',
      featureGates: {},
      reach,
    });
    billingCapabilities.mockResolvedValue({ features: { 'power-selector': false } });
    findAgentById.mockResolvedValue(named('person'));
    const assistant = await run('high', { directUserId: 'free', agentId: 'named-gemie' });
    expect(billingCapabilities).toHaveBeenCalledWith('free', 'token-1');
    expect(assistant.ctx?.requestedModel).toBe('auto');

    billingCapabilities.mockClear();
    findAgentById.mockResolvedValue(named('grants'));
    await run('high', { directUserId: 'free', agentId: 'named-gemie' });
    expect(billingCapabilities).not.toHaveBeenCalled();
  });
  it('preserves a verified machine caller’s legacy routing profile', async () => {
    resolveModel.mockResolvedValue(level('instant'));
    expect((await run('instant', { machine: true })).ctx?.requestedModel).toBe('instant');
    expect(billingCapabilities).not.toHaveBeenCalled();
  });
});
