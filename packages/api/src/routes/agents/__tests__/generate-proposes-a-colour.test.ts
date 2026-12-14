/**
 * `POST /agents/generate` proposes a COLOUR, and never a colour nobody offered.
 *
 * The colour is the gemie's account's, and its avatar and its chat are painted
 * in it, so it is proposed at the same moment as the name and the handle, and
 * by the same call. What makes this worth a test rather than a line of review
 * is the failure mode: a model asked for a closed vocabulary invents members of
 * it, and an invented Bloom preset key is not an error anywhere. It travels to
 * Oxy, Oxy stores the string, and every consumer falls back to a default
 * colour — so the agent renders in the wrong colour with nothing red anywhere.
 *
 * A REAL express server, because the subject is what the ROUTE answers. Only
 * the model is a fixture: `generateText` is replaced with whatever JSON the
 * case wants the model to have produced.
 */

import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** Exactly what the model answered with, verbatim, including the wrapper. */
  modelText: '',
  /** The system prompt the route built, so "was the vocabulary even sent" is assertable. */
  systemPrompt: '',
}));

vi.mock('ai', () => ({
  generateText: vi.fn(async (options: { system?: string }) => {
    state.systemPrompt = options.system ?? '';
    return { text: state.modelText };
  }),
}));

vi.mock('../../../lib/chat-core.js', () => ({
  resolveUtilityModel: async () => ({ provider: 'p', modelId: 'm', keyConfig: { keyId: 'k' } }),
  getAIModel: () => ({}),
}));

vi.mock('../../../middleware/auth.js', () => ({
  authenticateToken: (req: Request, _res: Response, next: NextFunction) => {
    (req as Request & { user?: { id: string } }).user = { id: 'oxy-caller' };
    next();
  },
}));

vi.mock('../../../lib/logger.js', () => ({
  log: { agents: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
}));

const { default: generateRouter } = await import('../generate.js');
const { AGENT_COLORS, agentColorFor } = await import('../../../lib/agent-color.js');

let app: Express;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  app = express();
  app.use(express.json());
  app.use('/agents', generateRouter);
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

/** The fields the route reads, with the colour left to each case. */
function modelAnswer(over: Record<string, unknown>): string {
  return JSON.stringify({
    name: 'Deep Reader',
    tagline: 'reads things',
    description: 'a description',
    systemPrompt: 'you read things',
    category: 'Research',
    tags: ['reading'],
    capabilityGrants: ['web'],
    archetype: 'qa',
    ...over,
  });
}

async function generate(): Promise<Record<string, unknown>> {
  const res = await fetch(`${baseUrl}/agents/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'an agent that reads long documents' }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  state.modelText = modelAnswer({});
  state.systemPrompt = '';
});

describe('the generator proposes a colour', () => {
  it('offers the vocabulary to the model at all', async () => {
    // The floor. Every assertion below is about what comes BACK, and all of
    // them would still pass with the colour silently dropped from the prompt —
    // the fallback would answer every one of them.
    await generate();

    expect(state.systemPrompt).toContain('"color"');
    for (const colour of AGENT_COLORS) expect(state.systemPrompt).toContain(`"${colour}"`);
  });

  it('passes through a colour the model was offered', async () => {
    // Deliberately NOT the colour `deep-reader` falls back to: a fixture that
    // collides with the fallback passes whether the passthrough works or not.
    state.modelText = modelAnswer({ color: 'mint' });

    expect(agentColorFor('deep-reader')).not.toBe('mint');
    expect((await generate()).color).toBe('mint');
  });

  it('answers an OFFERED colour when the model invents one', async () => {
    // The case this file exists for. `chartreuse` is not a Bloom preset, and
    // nothing downstream would refuse it: Oxy stores the string and every
    // renderer falls back, so the agent is simply the wrong colour forever.
    state.modelText = modelAnswer({ color: 'chartreuse' });
    const body = await generate();

    expect(body.color).not.toBe('chartreuse');
    expect(AGENT_COLORS).toContain(body.color);
  });

  it('answers an offered colour when the model names none at all', async () => {
    state.modelText = modelAnswer({});
    const body = await generate();

    expect(typeof body.color).toBe('string');
    expect(AGENT_COLORS).toContain(body.color);
  });

  /**
   * The fallback is DERIVED, not drawn.
   *
   * A random fallback passes every assertion above and is still wrong: asking
   * twice for the same agent would propose two different colours, and the
   * person watching the form would see one replace the other for no reason
   * they could name.
   */
  it('falls back to the same colour every time for the same handle', async () => {
    state.modelText = modelAnswer({ color: 'not-a-preset' });
    const first = await generate();
    const second = await generate();

    expect(first.color).toBe(second.color);
    expect(first.color).toBe(agentColorFor(first.suggestedUsername as string));
  });

  it('the fallback is not one fixed colour for every agent', async () => {
    // Otherwise "derived from the handle" and "hardcoded to teal" are the same
    // observation, and the assertion above holds for both.
    const colours = new Set(
      ['reader', 'scout', 'analyst', 'poet', 'courier', 'auditor'].map(agentColorFor),
    );
    expect(colours.size).toBeGreaterThan(1);
  });
});

/**
 * The route never answers a colour outside the offered vocabulary.
 *
 * WHICH colours may be offered is Oxy's: every preset it accepts on a bot account,
 * `FREE_USER_PROFILE_COLOR_PRESETS` from `@oxy.so/contracts`, which `lib/agent-color.ts` imports
 * rather than restates. What is left for a test of the ROUTE is the behaviour: whatever the model
 * answers, the response carries something that list contains.
 */
describe('the route answers only a colour it offered', () => {
  /**
   * What Oxy refuses on a bot: a brand preset (`oxy`, `faircoin`) is its own account's, `mono` is a
   * personal benefit, and `#ff00` is no colour at all. A model that names one must not have it
   * passed through, because it would travel to `POST /accounts` and be a 400 on a value the person
   * never typed.
   */
  it.each(['oxy', 'faircoin', 'mono', '#ff00'])(
    'does not pass %s through to the response',
    async (refused) => {
      state.modelText = modelAnswer({ color: refused });
      const body = await generate();

      expect(body.color).not.toBe(refused);
      expect(AGENT_COLORS).toContain(body.color);
    },
  );

  it('passes through a hex colour: any colour is an account colour', async () => {
    state.modelText = modelAnswer({ color: '#ff8b67' });
    expect((await generate()).color).toBe('#ff8b67');
  });

  it('offers every preset Oxy accepts on a bot account, and only those', async () => {
    const { FREE_USER_PROFILE_COLOR_PRESETS } = await import('@oxy.so/contracts');
    expect([...AGENT_COLORS]).toEqual([...FREE_USER_PROFILE_COLOR_PRESETS]);
  });
});

/**
 * The username the route proposes is lowercase, whatever the model named the agent.
 *
 * Oxy refuses a username with a capital (`USERNAME_NOT_LOWERCASE`) and never folds it, and this
 * answer is what the create screen offers to `POST /accounts`. The model names agents in title case
 * ("Deep Reader") and with accents, so the proposal is shaped from exactly the input that carries
 * capitals; asserted on the response, where the person's form reads it from.
 */
describe('the route proposes a lowercase username', () => {
  it.each([
    ['Deep Reader', 'deep-reader'],
    ['NADIA', 'nadia'],
    ['Élodie Müller', 'elodie-muller'],
    ['ℍello Wörld', 'hello-world'],
  ])('proposes %j as %j', async (name, expected) => {
    state.modelText = modelAnswer({ name });
    const body = await generate();

    expect(body.suggestedUsername).toBe(expected);
    expect(body.suggestedUsername).toBe((body.suggestedUsername as string).toLowerCase());
  });

  it('proposes a lowercase fallback when the name proposes nothing', async () => {
    state.modelText = modelAnswer({ name: 'Al' });
    const body = await generate();

    expect(body.suggestedUsername).toMatch(/^agent-[0-9a-f]{8}$/);
  });
});
