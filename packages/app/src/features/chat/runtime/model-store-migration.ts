import {
  DEFAULT_POWER_LEVEL,
  isDeviceModelId,
  isPowerLevel,
  normalizePowerPreference,
  type PowerLevel,
} from '@gemies/sdk/model';

/** What `migrateModelState` returns; the store's persisted half. */
export interface PersistedModelState {
  /** A power level, or a model on one of the person's own devices (`local/…`). */
  selectedLevel: PowerLevel | string;
}

/**
 * Restore the power preference from every supported store version.
 *
 * v4 replaced the model picker with power levels: the person chooses how much
 * power a turn gets, and Oxy chooses the model. So:
 *
 *  - **Any stored model** — a real `publisher/model` (v3), one of Alia's old
 *    invented modes or routing profiles (`mode:*`, `route:*`, `profile:*`), a
 *    retired `alia-*` alias, or nothing — becomes `auto`. None is guessed into
 *    a level: a model's name says nothing reliable about its power.
 *  - **The old `instant` / `max` efforts** (stores before v3) become `auto`
 *    and `ultra`. Auto covers quick, low-cost turns.
 *  - **A model on the person's own device** (`local/…`) survives: it is their
 *    machine, not a model Alia offers.
 *  - Current manual levels survive. The retired Instant preference becomes Auto. The effort and the pinned models are
 *    dropped: a level carries its own effort, and there are no models to pin.
 */
export function migrateModelState(persisted: unknown, version: number): PersistedModelState {
  const state = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as Record<
    string,
    unknown
  >;
  if (version >= 4 && (isPowerLevel(state.selectedLevel) || isDeviceModelId(state.selectedLevel))) {
    return { selectedLevel: normalizePowerPreference(state.selectedLevel) };
  }
  if (isDeviceModelId(state.selectedModel)) {
    return { selectedLevel: state.selectedModel };
  }
  return {
    selectedLevel: version < 3 && state.reasoningEffort === 'max' ? 'ultra' : DEFAULT_POWER_LEVEL,
  };
}
