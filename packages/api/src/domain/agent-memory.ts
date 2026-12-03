/**
 * What a gemie remembers about a person: the closed sets and limits of one record
 * (`agent_memories`, docs/memory-system.md). The limits are code constants.
 */

export const AGENT_MEMORY_TYPES = [
  'short_term',
  'long_term',
  'preference',
  'fact',
  'situation',
] as const;
export type AgentMemoryType = (typeof AGENT_MEMORY_TYPES)[number];

/** Said by the person, or concluded by the gemie. A gemie never acts on an inference alone. */
export const AGENT_MEMORY_SOURCES = ['user_stated', 'inferred'] as const;
export type AgentMemorySource = (typeof AGENT_MEMORY_SOURCES)[number];

/**
 * The special categories of GDPR Art. 9 (and criminal records, Art. 10). A memory in one is
 * stored only when the person asks for it, and never drives a recommendation or a follow-up.
 */
export const AGENT_MEMORY_SENSITIVITIES = [
  'health',
  'religion',
  'politics',
  'sexuality',
  'ethnicity',
  'trade_union',
  'genetic',
  'biometric',
  'criminal',
] as const;
export type AgentMemorySensitivity = (typeof AGENT_MEMORY_SENSITIVITIES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a record of a type holds when nobody says; a type absent here holds until changed. */
export const AGENT_MEMORY_DEFAULT_VALIDITY_MS: Partial<Record<AgentMemoryType, number>> = {
  short_term: 7 * DAY_MS,
  situation: 14 * DAY_MS,
};

/** An expired `short_term` record is hidden at once and deleted this long after. */
export const AGENT_MEMORY_SHORT_TERM_RETENTION_SECONDS = 30 * 24 * 60 * 60;

export const AGENT_MEMORY_DEFAULT_IMPORTANCE = 2;
export const AGENT_MEMORY_INFERRED_CONFIDENCE = 0.6;
/** One record is one thing worth remembering. Migrated records may be longer. */
export const AGENT_MEMORY_CONTENT_MAX_CHARS = 2_000;
/** Current records one gemie holds about one person. */
export const AGENT_MEMORY_MAX_ACTIVE = 1_000;
/** Furthest ahead a follow-up may be set. */
export const AGENT_MEMORY_FOLLOW_UP_MAX_AHEAD_MS = 365 * DAY_MS;

/** A shared channel's memory is kept under this key instead of a person's id. */
export const CHANNEL_MEMORY_KEY_PREFIX = 'channel-binding:';
