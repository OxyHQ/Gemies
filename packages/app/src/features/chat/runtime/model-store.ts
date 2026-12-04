import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { persist, createJSONStorage } from 'zustand/middleware';
import { DEFAULT_POWER_LEVEL, normalizePowerPreference, type PowerLevel } from '@gemies/sdk/model';
import { migrateModelState } from './model-store-migration';

/**
 * What the user last chose, across app launches.
 *
 * HOW MUCH POWER a turn gets ({@link ModelState.selectedLevel}). Whether Alia may search the web is
 * not a choice held here: she can always search, and the server decides when it is worth it.
 *
 * The store holds the REQUESTED value and never validates it:
 * `resolveModeSelection` (`src/features/chat/model/power-levels.ts`) is where a
 * choice the app cannot send right now is answered for.
 */
interface ModelState {
  /**
   * A power level (`auto`, `medium`, `high`, `xhigh`, `pro`,
   * `ultra`), or a model on one of the person's own devices (`local/…`).
   * `auto` is where everyone starts: Oxy picks the level each turn needs.
   * Never a hosted model: Alia's users choose power, not models.
   */
  selectedLevel: PowerLevel | string;

  setSelectedLevel: (level: PowerLevel | string) => void;
}

export const useModelStore = create<ModelState>()(
  persist(
    (set) => ({
      selectedLevel: DEFAULT_POWER_LEVEL,

      setSelectedLevel: (level) => set({ selectedLevel: normalizePowerPreference(level) }),
    }),
    {
      name: 'chat-storage', // keep same key for backwards compat
      storage: createJSONStorage(() => AsyncStorage),
      version: 6,
      /**
       * v4 introduced power levels, v5 retired the web search switch and v6
       * moves previous manual Instant choices to Auto.
       */
      migrate: (persisted, version) => migrateModelState(persisted, version) as ModelState,
    },
  ),
);
