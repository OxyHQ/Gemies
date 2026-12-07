import { describe, expect, it } from 'vitest';
import type { ModelMessage } from 'ai';
import type { AgentMemoryRow } from '../../../db/agents/agentMemoryRepository.js';
import { saidByPerson } from '../agent-memory-runtime.js';
import {
  defaultValidUntil,
  memoryLine,
  memoryRelation,
  memorySearchQuery,
  parseMemoryDate,
  rankMemories,
} from '../memory-records.js';

const NOW = new Date('2026-12-03T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

function row(over: Partial<AgentMemoryRow> & { id: string }): AgentMemoryRow {
  return {
    agentId: 'agent',
    oxyUserId: 'person',
    actorOxyAccountId: 'agent',
    type: 'long_term',
    content: over.id,
    importance: 2,
    source: 'user_stated',
    confidence: 1,
    sensitivity: null,
    phoneVisibility: 'private',
    validUntil: null,
    followUpAt: null,
    followedUpAt: null,
    followUpAttemptedAt: null,
    supersedesId: null,
    supersededAt: null,
    personEditedAt: null,
    lastUsedAt: null,
    sourceDocumentId: null,
    purgeAt: null,
    createdAt: daysAgo(10),
    updatedAt: daysAgo(10),
    ...over,
  };
}

describe('how a new memory relates to a kept one', () => {
  it('is a duplicate when only case and punctuation differ', () => {
    expect(memoryRelation('Lives in Madrid.', 'lives in madrid')).toBe('duplicate');
  });

  it('is a refinement when nearly every word is the same', () => {
    expect(
      memoryRelation(
        'Is training hard for a half marathon next March in Valencia',
        'Is training hard for a marathon next March in Valencia',
      ),
    ).toBe('refinement');
  });

  it('is only related when the subject is shared, so the writer decides', () => {
    expect(memoryRelation('Lives in Barcelona', 'Lives in Madrid')).toBe('related');
    expect(memoryRelation('Does not like coffee', 'Likes coffee')).toBe('related');
  });

  it('is nothing when they share no word that means anything', () => {
    expect(memoryRelation('Plays the cello', 'Lives in Madrid')).toBeNull();
    expect(memoryRelation('The dog is a pug', 'The car is red')).toBeNull();
  });
});

describe('the recall query', () => {
  it('searches any word, by prefix, so another form of it still matches', () => {
    expect(memorySearchQuery('What is she studying?')).toBe('what:* | study:*');
    expect(memorySearchQuery('studies')).toBe('stud:*');
  });

  it('lets nothing but letters and digits into the expression', () => {
    expect(memorySearchQuery("'); drop table x; -- | & !")).toBe('drop:* | tabl:*');
    expect(memorySearchQuery('the a !!')).toBeNull();
  });
});

describe('ranking', () => {
  it('puts what the query found first, however old or minor', () => {
    const ranked = rankMemories(
      [row({ id: 'key', importance: 3, updatedAt: NOW }), row({ id: 'found', importance: 1 })],
      new Map([['found', 0.1]]),
      NOW,
    );
    expect(ranked.map((r) => r.id)).toEqual(['found', 'key']);
  });

  it('weighs importance and recency, and a recall keeps a memory from fading', () => {
    const rows = [
      row({ id: 'old', updatedAt: daysAgo(120), createdAt: daysAgo(120) }),
      row({ id: 'recalled', updatedAt: daysAgo(120), lastUsedAt: daysAgo(1) }),
      row({ id: 'important', importance: 3, updatedAt: daysAgo(120) }),
    ];
    expect(rankMemories(rows, new Map(), NOW).map((r) => r.id)).toEqual([
      'important',
      'recalled',
      'old',
    ]);
  });
});

describe('validity and rendering', () => {
  it('ends a short-term memory in a week and a situation in two', () => {
    expect(defaultValidUntil('short_term', NOW)).toEqual(new Date('2026-12-10T12:00:00Z'));
    expect(defaultValidUntil('situation', NOW)).toEqual(new Date('2026-12-17T12:00:00Z'));
    expect(defaultValidUntil('fact', NOW)).toBeNull();
  });

  it('reads an ISO date as mid-morning and refuses anything else', () => {
    expect(parseMemoryDate('2026-12-24')).toEqual(new Date('2026-12-24T10:00:00Z'));
    expect(parseMemoryDate('2026-12-24T18:30:00+01:00')).toEqual(new Date('2026-12-24T17:30:00Z'));
    expect(parseMemoryDate('next week')).toBeNull();
    expect(parseMemoryDate('2026-13-45')).toBeNull();
  });

  it('marks an inference and a special category where the model reads them', () => {
    const line = memoryLine(row({ id: 'm1', source: 'inferred', sensitivity: 'health' }), NOW);
    expect(line).toContain('[m1]');
    expect(line).toContain('inferred, unconfirmed');
    expect(line).toContain('sensitive: health, never recommend from it');
  });
});

describe('the words a person asked with', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: 'remember that I am diabetic' },
    { role: 'assistant', content: 'Sure.' },
    { role: 'user', content: [{ type: 'text', text: 'Please   REMEMBER my allergy to nuts' }] },
  ];

  it('are looked for in their latest message only', () => {
    expect(saidByPerson(messages, 'please remember my allergy')).toBe(true);
    expect(saidByPerson(messages, 'remember that I am diabetic')).toBe(false);
  });

  it('are not found in nothing', () => {
    expect(saidByPerson(messages, undefined)).toBe(false);
    expect(saidByPerson(messages, 'my')).toBe(false);
    expect(saidByPerson([], 'please remember my allergy')).toBe(false);
    expect(saidByPerson(undefined, 'please remember my allergy')).toBe(false);
  });
});
