/**
 * The agent editor's autosave reaches `PATCH /agents/:id` and PERSISTS.
 *
 * ## The bug this is written from
 *
 * It did not. Every autosave the screen sent was a **400**, on every keystroke,
 * for as long as the screen has existed — so the prompt, the tagline, the
 * description, the skills, the knowledge and the capabilities were all
 * decorative. The whole editor was.
 *
 * The cause was two lists free to disagree: the editor put `permissions` in the
 * body and `updateAgentSchema` — `.strict()` — did not name it, so zod raised
 * `unrecognized_keys` and the handler answered `400 Invalid input`. Nothing
 * surfaced it, because the failure was swallowed twice on the way back: the
 * store logged and the screen had a literal `} catch { // silent }`, with the
 * spinner cleared in `finally`, so the UI said "saved".
 *
 * ## Why this file censuses SOURCE and also drives the route
 *
 * This file read the body out of the Expo editor's source
 * (`use-agent-autosave.ts`), so the two lists could not drift. That editor is
 * gone from this branch (the Bloom app in `packages/native` replaces it), so its
 * last body is frozen below, key for key, and still sent through a real express
 * server: a body the schema accepts must survive the route and land in the
 * repository.
 */

import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentKnowledgeRef, AgentSkillRef } from '../../db/agents/agentRepository.js';

/**
 * The keys of the editor's DRAFT save, the agent row's own fields, as the Expo editor's autosave
 * hook last sent them (#608 §4). Its other save is who a gemie with no Oxy account is (its name and
 * colour, ADR 0036), asserted on its own below.
 */
const EDITOR_SAVE_KEYS: readonly string[] = [
  'access',
  'archetype',
  'archetypeConfig',
  'capabilityGrants',
  'category',
  'character',
  'description',
  'knowledge',
  'modelId',
  'price',
  'skills',
  'starters',
  'systemPrompt',
  'tagline',
  'tags',
];

const state = vi.hoisted(() => ({
  userId: 'oxy-caller',
  accessToken: 'token-abc' as string | undefined,
}));

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: Request, _res: Response, next: NextFunction) => {
    const typed = req as Request & { user?: { id: string }; accessToken?: string };
    typed.user = { id: state.userId };
    typed.accessToken = state.accessToken;
    next();
  },
  optionalAuth: (req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../../lib/oxy.js', () => ({
  oxy: {
    users: { lookupMany: async () => ({ found: [], missing: [], failed: [] }) },
    assets: { publicUrl: (id: string) => id },
  },
}));

/**
 * The act-as verdict is stubbed here, unlike in `agents-identity.test.ts`.
 *
 * That file is about the verdict and runs the real one. This file is about the
 * BODY, and a real verdict would only add an Oxy double between the request and
 * the assertion.
 */
const accountLook = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../lib/agent-account.js', () => ({
  setAgentAccountCharacter: accountLook,
  loadAgentForActor: vi.fn(async () => ({ ok: true, agent: AGENT_ROW })),
  verifyAgentAccount: vi.fn(async () => ({ permitted: true })),
  refusalMessage: () => 'refused',
  refusalStatus: () => 403,
}));

const repository = vi.hoisted(() => ({
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  deleteAgent: vi.fn(),
  findAgentById: vi.fn(),
  // Typed, because `async () => []` infers `never[]` and a test that then puts
  // a real skill in it does not compile.
  findAgentSkills: vi.fn(async (): Promise<AgentSkillRef[]> => []),
  findAgentKnowledge: vi.fn(async (): Promise<AgentKnowledgeRef[]> => []),
  listAgentCatalogue: vi.fn(async () => ({ agents: [], total: 0 })),
  listAgentsByAuthor: vi.fn(async () => []),
  withoutInternalAgentBindings: vi.fn((agent: Record<string, unknown>) => {
    const { ownerOxyAccountId: _owner, ...rest } = agent;
    return rest;
  }),
}));
vi.mock('../../db/agents/agentRepository.js', () => repository);
vi.mock('../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../lib/agent-identity.js', () => ({
  attachAgentIdentity: async (agent: unknown) => agent,
  attachAgentIdentities: async (agents: unknown) => agents,
}));
vi.mock('../../lib/logger.js', () => ({
  log: {
    agents: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    general: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  },
}));
// The model check asks Oxy's catalogue; this file is about the body, not the catalogue.
vi.mock('../../lib/chat-core.js', () => ({
  resolveModel: vi.fn(async (modelId: string) => ({ modelId })),
}));
// The live catalogue is the app's; this file is about what the route does with its answer.
const gates = vi.hoisted(() => ({
  refusal: null as string | null,
  unreadable: false,
  refuseFeatureGates: vi.fn(),
}));
vi.mock('../../lib/agent-features.js', () => ({
  refuseFeatureGates: async (...args: unknown[]) => {
    gates.refuseFeatureGates(...args);
    if (gates.unreadable) throw new Error('catalogue unavailable');
    return gates.refusal;
  },
}));
const tools = vi.hoisted(() => ({
  refusal: null as string | null,
  unreadable: false,
  refusePrimaryTools: vi.fn(),
}));
vi.mock('../../lib/agent-primary-tools.js', () => ({
  refusePrimaryTools: async (...args: unknown[]) => {
    tools.refusePrimaryTools(...args);
    if (tools.unreadable) throw new Error('catalogue unavailable');
    return tools.refusal;
  },
}));
vi.mock('../../lib/trigger-engine.js', () => ({
  reloadTrigger: vi.fn(),
  generateWebhookToken: () => 'tok',
}));

const AGENT_ROW = {
  _id: 'agent-1',
  id: 'agent-1',
  identity: { source: 'oxy', oxyAccountId: 'acct-bot' },
  tagline: 'finds things out',
  description: 'a description',
  author: 'oxy-caller',
  category: 'research',
  tags: [],
  rating: 0,
  reviewCount: 0,
  usageCount: 0,
  hireCount: 0,
  price: null,
  capabilityGrants: [],
  isFeatured: false,
  isTrending: false,
  isPublished: true,
  status: 'active',
  access: 'private',
  systemPrompt: null,
  scheduleInterval: null,
  archetype: 'general',
  archetypeConfig: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const { default: crudRouter } = await import('../agents/crud.js');

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app: Express = express();
  app.use(express.json());
  app.use('/agents', crudRouter);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  repository.updateAgent.mockResolvedValue(AGENT_ROW);
  repository.findAgentById.mockResolvedValue(AGENT_ROW);
  // `clearAllMocks` keeps implementations, so a child list one test installs
  // would still be there in the next one.
  repository.findAgentSkills.mockResolvedValue([]);
  repository.findAgentKnowledge.mockResolvedValue([]);
});

/** A value the schema will accept for each key the editor can send. */
const VALUE_FOR: Readonly<Record<string, unknown>> = {
  tagline: 'a tagline',
  description: 'a description',
  systemPrompt: 'you are helpful',
  category: 'research',
  tags: ['one'],
  capabilityGrants: ['web', 'mcp:conn-1'],
  skills: ['skill-1'],
  knowledge: ['file-1'],
  price: 12,
  access: 'public',
  archetype: 'general',
  archetypeConfig: { citeSources: true },
  isPublished: false,
  status: 'active',
  scheduleInterval: 60,
  modelId: 'acme/chat-1',
  character: { shape: 'heart', eyes: 'oval', eyewear: 'none', accessory: 'bow' },
  starters: [{ title: 'Pisos en Gràcia', prompt: 'Busca pisos en Gràcia' }],
};

async function patch(body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}/agents/agent-1`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('the editor and the route agree on what a save contains', () => {
  it('has a fixture value for every key the editor sends', () => {
    // Without this, a key the editor added and the fixture did not know about
    // would be sent as `undefined`, dropped by `JSON.stringify`, and the route
    // test below would pass while never exercising the new field at all.
    const unmapped = EDITOR_SAVE_KEYS.filter((key) => VALUE_FOR[key] === undefined);
    expect(
      unmapped,
      `${unmapped.join(', ')} is sent by the agent editor and has no fixture here. ` +
        'Add one, and make sure `updateAgentSchema` names the field.',
    ).toEqual([]);
  });

  /**
   * THE ONE. The editor's real body, through the real route, to a 200.
   *
   * This is what was red: `permissions` in the payload against a `.strict()`
   * schema that did not name it, on every autosave, silently.
   */
  it('answers 200 to the exact body the editor sends, and persists every field', async () => {
    const keys = EDITOR_SAVE_KEYS;
    /**
     * Every key gets a VALUE, including one the fixture does not know.
     *
     * `undefined` would be dropped by `JSON.stringify` on the way out, so a key
     * the editor sends and the schema refuses would never reach the route — and
     * this test would answer 200 over a body missing the very field that breaks
     * it. The sentinel is what makes the 400 reproducible here.
     */
    const body = Object.fromEntries(keys.map((key) => [key, VALUE_FOR[key] ?? 'unmapped']));

    const res = await patch(body);

    expect(res.status, `PATCH refused the editor's own body: ${JSON.stringify(res.body)}`).toBe(
      200,
    );
    expect(repository.updateAgent).toHaveBeenCalledTimes(1);
    // The look is the Oxy account's too: every other app draws the bot from there.
    expect(accountLook).toHaveBeenCalledWith(
      expect.objectContaining({ character: VALUE_FOR.character }),
    );

    /**
     * Reached the repository, not merely survived the schema. The route renames
     * two of them on the way through — `skills` and `knowledge` become
     * `skillIds` and `libraryFileIds` — so the check is that nothing was
     * DROPPED rather than that the names match.
     */
    const written = repository.updateAgent.mock.calls[0][2] as Record<string, unknown>;
    const renamed: Readonly<Record<string, string>> = {
      skills: 'skillIds',
      knowledge: 'libraryFileIds',
    };
    const missing = keys.filter(
      (key) => !(renamed[key] ?? key in written) && !((renamed[key] ?? key) in written),
    );
    expect(missing, `${missing.join(', ')} never reached the repository`).toEqual([]);
    expect(written.capabilityGrants).toEqual(['web', 'mcp:conn-1']);
  });

  /**
   * A gemie with no Oxy account (ADR 0036) keeps its name and colour on its row: the editor's
   * identity save for it reaches the row, and nothing is written to an account.
   */
  it('saves the name and colour of a gemie with no Oxy account to its row', async () => {
    const local = {
      ...AGENT_ROW,
      identity: { source: 'local', name: 'Claude Code · desk', color: 'orange' },
      isPublished: false,
    };
    const { loadAgentForActor } = await import('../../lib/agent-account.js');
    vi.mocked(loadAgentForActor).mockResolvedValueOnce({ ok: true, agent: local as never });

    const res = await patch({ name: 'Desk', color: '#ff8b67' });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(repository.updateAgent).toHaveBeenCalledWith(expect.anything(), 'agent-1', {
      localName: 'Desk',
      localColor: '#ff8b67',
    });
    expect(accountLook).not.toHaveBeenCalled();
  });

  it('refuses a colour that is not one a gemie may wear', async () => {
    const res = await patch({ color: 'not-a-colour' });
    expect(res.status).toBe(400);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  /**
   * A character carries no colour: the gemie's is its account's. A paint is refused, not stripped,
   * so a client that still edits one hears it rather than having the colour it showed dropped, and
   * nothing reaches the row or the account.
   */
  it.each([
    ['a named paint', { color: 'pink' }],
    ['a free hex', { bodyColor: '#ff8b67' }],
  ])('refuses a character with %s', async (_label, paint) => {
    const res = await patch({ character: { ...(VALUE_FOR.character as object), ...paint } });

    expect(res.status).toBe(400);
    expect(repository.updateAgent).not.toHaveBeenCalled();
    expect(accountLook).not.toHaveBeenCalled();
  });

  /**
   * THE ANSWER, not the write: a save comes back in the SAME shape a read does.
   *
   * `useUpdateAgent` puts this body straight into the `agents.detail` cache, so
   * whatever it omits, every screen reading that agent loses. It omitted
   * `skills` and `knowledge` — `GET /agents/:id` attaches them and this did not
   * — and the editor, re-seeding from the cache, then sent `skills: []` on its
   * next autosave and DELETED them.
   *
   * Asserted against the child lists the repository actually holds, so an empty
   * pair cannot pass for a present one.
   */
  it('answers with the child lists, exactly as GET does', async () => {
    repository.findAgentSkills.mockResolvedValue([
      { _id: 'skill-1', name: 'research', displayName: 'Research', icon: '🔎', color: 'blue' },
    ]);
    repository.findAgentKnowledge.mockResolvedValue([
      {
        _id: 'file-1',
        name: 'handbook.pdf',
        type: 'pdf',
        category: 'docs',
        url: 'https://x/handbook.pdf',
      },
    ]);

    const res = await patch({ tagline: 'a tagline' });

    expect(res.status).toBe(200);
    const agent = res.body.agent as Record<string, unknown>;
    expect(agent.skills, 'a save that answers without skills wipes them on the next one').toEqual([
      { _id: 'skill-1', name: 'research', displayName: 'Research', icon: '🔎', color: 'blue' },
    ]);
    expect(agent.knowledge).toEqual([
      {
        _id: 'file-1',
        name: 'handbook.pdf',
        type: 'pdf',
        category: 'docs',
        url: 'https://x/handbook.pdf',
      },
    ]);
  });

  it('reads them AFTER the write, so the answer is what was just stored', async () => {
    // The control for the test above: attaching the lists the request came in
    // with would satisfy it just as well, and would be wrong — the write
    // replaces them, so the answer has to come from the repository.
    await patch({ skills: ['skill-2'] });

    expect(repository.updateAgent).toHaveBeenCalledTimes(1);
    expect(repository.findAgentSkills).toHaveBeenCalledWith(expect.anything(), 'agent-1');
    const [updateOrder] = repository.updateAgent.mock.invocationCallOrder;
    const [readOrder] = repository.findAgentSkills.mock.invocationCallOrder;
    expect(readOrder).toBeGreaterThan(updateOrder);
  });

  it('still refuses a key the schema does not name, which is what made the bug', async () => {
    // The positive control for the 200 above: `.strict()` is still strict, so
    // the pass is the body being right rather than the schema being loose.
    const res = await patch({ tagline: 'fine', somethingNobodyDeclared: true });

    expect(res.status).toBe(400);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it('refuses a capability grant outside the vocabulary rather than storing it', async () => {
    // Refused at the boundary, where somebody can still be told — the reader
    // that runs at request time drops what it cannot parse, and a grant that
    // was silently dropped is the failure mode this whole change is about.
    expect((await patch({ capabilityGrants: ['not-a-family'] })).status).toBe(400);
    // A bare CONNECTOR family is a blank cheque over rows, and is refused too.
    expect((await patch({ capabilityGrants: ['mcp'] })).status).toBe(400);
    expect((await patch({ capabilityGrants: ['oxy_service'] })).status).toBe(400);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  /**
   * An agent saved before `shell` and `files` were retired, opened in an editor
   * that still holds them.
   *
   * Migration 0071 removes them from the table, but an editor that loaded the
   * agent before the deploy echoes its whole grant list back on every autosave.
   * Refusing that as "not a capability grant" would 400 every keystroke — the
   * bug this file was written from — so a RETIRED family is dropped and the save
   * goes through, while an unknown one is still refused (the test above).
   */
  it('saves an agent whose editor still holds a retired grant, and drops only that', async () => {
    const stale = { ...AGENT_ROW, capabilityGrants: ['web', 'shell', 'files', 'mcp:conn-1'] };
    repository.findAgentById.mockResolvedValue(stale);
    repository.updateAgent.mockResolvedValue({ ...stale, capabilityGrants: ['web', 'mcp:conn-1'] });

    const keys = EDITOR_SAVE_KEYS;
    const body = Object.fromEntries(keys.map((key) => [key, VALUE_FOR[key] ?? 'unmapped']));
    body.capabilityGrants = stale.capabilityGrants;

    const res = await patch(body);

    expect(res.status, `PATCH refused a stale grant list: ${JSON.stringify(res.body)}`).toBe(200);
    expect(repository.updateAgent).toHaveBeenCalledTimes(1);
    const written = repository.updateAgent.mock.calls[0][2] as Record<string, unknown>;
    expect(written.capabilityGrants).toEqual(['web', 'mcp:conn-1']);
    // The rest of the save survived: the prompt the owner was typing is the
    // thing a refused autosave used to lose.
    expect(written.systemPrompt).toBe(VALUE_FOR.systemPrompt);
  });

  it('STORES both shapes of an agent grant, which is the other half of that rule', async () => {
    /**
     * `agent` alone is the one bare instanced grant the vocabulary accepts —
     * "every one of my active agents", re-resolved each turn — and `agent:<id>`
     * is the same family named a row at a time. Both have to survive the write
     * path: a grant refused here is a switch that reads as saved and is not,
     * which is exactly the 400-on-every-autosave this file was written for.
     */
    const both = ['agent', 'agent:ag-1'];
    const res = await patch({ capabilityGrants: both });

    expect(res.status).toBe(200);
    expect(repository.updateAgent).toHaveBeenCalledTimes(1);
    // Reached the repository, not merely survived the schema — the same
    // distinction the 200 above makes for the editor's whole body.
    const written = repository.updateAgent.mock.calls[0][2] as Record<string, unknown>;
    expect(written.capabilityGrants).toEqual(both);
  });
});

describe('the owner edits starters and feature gates on the same route', () => {
  beforeEach(() => {
    gates.refusal = null;
    gates.unreadable = false;
  });

  it('stores the starters and a gate the live catalogue declares', async () => {
    const starters = [{ title: 'Lease review', prompt: 'Can you review my lease for red flags?' }];
    const featureGates = { 'attachments.documents': { app: 'homiio', feature: 'files' } };
    const res = await patch({ starters, featureGates });
    expect(res.status).toBe(200);
    expect(gates.refuseFeatureGates).toHaveBeenCalledWith(featureGates);
    expect(repository.updateAgent.mock.calls[0][2]).toMatchObject({ starters, featureGates });
  });

  it('stores the deep research and power level gates Clarity sells', async () => {
    const featureGates = {
      deep_research: { app: 'clarity', feature: 'research' },
      'power_level.pro': { app: 'clarity', feature: 'pro' },
      'power_level.ultra': { app: 'clarity', feature: 'ultra' },
    };
    expect((await patch({ featureGates })).status).toBe(200);
    expect(repository.updateAgent.mock.calls[0][2]).toMatchObject({ featureGates });
  });

  it.each(['power_level.auto', 'power_level.instant', 'power_level.xhigh'])(
    'refuses %s: auto reaches it without being asked, so a gate on it would be no gate',
    async (key) => {
      const res = await patch({ featureGates: { [key]: { app: 'clarity', feature: 'x' } } });
      expect(res.status).toBe(400);
      expect(repository.updateAgent).not.toHaveBeenCalled();
    },
  );

  it('refuses a gate the app does not declare, and writes nothing', async () => {
    gates.refusal = 'featureGates.attachments.documents: homiio declares no feature "files"';
    const res = await patch({
      featureGates: { 'attachments.documents': { app: 'homiio', feature: 'files' } },
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ param: 'featureGates' });
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it('answers 503 when the catalogues cannot be read, rather than saving an unchecked gate', async () => {
    gates.unreadable = true;
    const res = await patch({
      featureGates: { 'attachments.images': { app: 'homiio', feature: 'photos' } },
    });
    expect(res.status).toBe(503);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an Alia feature that does not exist',
      { featureGates: { 'voice.calls': { app: 'a', feature: 'b' } } },
    ],
    [
      'a malformed feature key',
      { featureGates: { 'attachments.images': { app: 'a', feature: 'B!' } } },
    ],
    [
      'too many starters',
      { starters: Array.from({ length: 7 }, () => ({ title: 't', prompt: 'p' })) },
    ],
    ['an empty starter', { starters: [{ title: ' ', prompt: 'p' }] }],
  ])('refuses %s', async (_label, body) => {
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it('does not ask the catalogue when no gate is being saved', async () => {
    await patch({ tagline: 'a tagline' });
    expect(gates.refuseFeatureGates).not.toHaveBeenCalled();
  });
});

describe('the owner names the primary tools on the same route', () => {
  beforeEach(() => {
    tools.refusal = null;
    tools.unreadable = false;
    tools.refusePrimaryTools.mockClear();
  });

  it('stores tools the live catalogue offers agents', async () => {
    const primaryTools = ['homiio:resolvePlace', 'homiio:searchListings'];
    const res = await patch({ primaryTools });
    expect(res.status).toBe(200);
    expect(tools.refusePrimaryTools).toHaveBeenCalledWith(primaryTools);
    expect(repository.updateAgent.mock.calls[0][2]).toMatchObject({ primaryTools });
  });

  it('refuses a tool the catalogue does not offer, and writes nothing', async () => {
    tools.refusal = 'primaryTools: homiio offers no tool "nothing"';
    const res = await patch({ primaryTools: ['homiio:nothing'] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ param: 'primaryTools' });
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it('answers 503 when the catalogues cannot be read, rather than saving unchecked tools', async () => {
    tools.unreadable = true;
    expect((await patch({ primaryTools: ['homiio:saveHome'] })).status).toBe(503);
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });

  it.each([
    ['a bare tool name', { primaryTools: ['searchListings'] }],
    ['too many tools', { primaryTools: Array.from({ length: 13 }, (_, n) => `homiio:tool${n}`) }],
  ])('refuses %s before asking the catalogue', async (_label, body) => {
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(tools.refusePrimaryTools).not.toHaveBeenCalled();
    expect(repository.updateAgent).not.toHaveBeenCalled();
  });
});
