import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  research: vi.fn(),
  finalize: vi.fn(),
  refund: vi.fn(),
}));
vi.mock('../../research/research-engine.js', () => ({ runDeepResearch: state.research }));
vi.mock('../../credits-manager.js', () => ({
  finalizeCredits: state.finalize,
  refundReservation: state.refund,
}));
vi.mock('../../conversation-saver.js', () => ({
  saveConversation: vi.fn(async () => undefined),
  generateConversationTitle: vi.fn(async () => null),
}));
vi.mock('../../autonomy/runtime.js', () => ({
  runAutonomyAfterChat: vi.fn(async () => undefined),
}));
vi.mock('../../logger.js', () => ({
  log: { v1: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
}));

import { handleDeepResearch, type DeepResearchContext } from '../deep-research-handler.js';

const report = {
  status: 'complete',
  report: 'Findings',
  sources: [],
  subQuestions: [],
  totalSearches: 1,
  findingsSummary: '',
};

function context(question = 'Why?') {
  const res = { writableEnded: false, write: vi.fn(), end: vi.fn() };
  const settlement = { creditsSettled: false };
  const ctx = {
    res,
    requestId: 'request',
    modelId: 'model',
    userId: 'person',
    agentId: 'agent',
    messages: [{ role: 'user', content: question }],
    creditReservation: { userId: 'person', creditsReserved: 1 },
    autonomyRuntime: null,
    requestStartTime: Date.now(),
    globalTimer: setTimeout(() => undefined, 0),
    settlement,
  } as unknown as DeepResearchContext;
  return { ctx, res, settlement };
}

describe('how a deep research turn ends', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.research.mockResolvedValue(report);
    state.finalize.mockResolvedValue({ creditsCharged: 1, creditsRemaining: 1 });
  });

  it('completes: settles and closes the stream once', async () => {
    const { ctx, res, settlement } = context();
    expect(await handleDeepResearch(ctx)).toBe('completed');
    expect(state.finalize).toHaveBeenCalledTimes(1);
    expect(settlement.creditsSettled).toBe(true);
    expect(res.end).toHaveBeenCalledTimes(1);
  });

  it('fails: leaves the one release of the hold to the route', async () => {
    state.research.mockRejectedValue(new Error('search failed'));
    const { ctx, res, settlement } = context();
    expect(await handleDeepResearch(ctx)).toBe('failed');
    expect(state.refund).not.toHaveBeenCalled();
    expect(settlement.creditsSettled).toBe(false);
    expect(res.end).toHaveBeenCalledTimes(1);
  });

  it('stays completed when only the settlement fails', async () => {
    state.finalize.mockRejectedValue(new Error('database unavailable'));
    const { ctx, settlement } = context();
    expect(await handleDeepResearch(ctx)).toBe('completed');
    expect(settlement.creditsSettled).toBe(false);
  });

  it('leaves an empty question to the ordinary turn', async () => {
    expect(await handleDeepResearch(context('  ').ctx)).toBe('skipped');
    expect(state.research).not.toHaveBeenCalled();
  });
});
