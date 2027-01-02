import {
  type ComponentRef,
  type RefObject,
  createContext,
  useContext,
  useSyncExternalStore,
} from 'react';
import type { View } from 'react-native';

/** Keep the live ref for this presentation. Its target can disappear while the sheet loads. */
export type AskLauncherOrigin = RefObject<ComponentRef<typeof View> | null>;

/** The one line a visible launcher can show while Alia is minimized. */
export interface GemieAskLauncherState {
  mode: 'voice' | 'reply';
  speaker: 'user' | 'alia';
  role: 'user' | 'alia';
  phraseId: string;
  text: string;
  isFinal: boolean;
  /** The microphone's outgoing audio. Absent until the call has reported it. */
  isMuted?: boolean;
}

type Notify = () => void;
const none = () => null;
const ignore = () => () => {};

/** One per provider and signed-in account. Only launcher subscribers follow transcript updates. */
export function createAskLauncher() {
  const indicators = new Set<Notify>();
  const presence = new Set<Notify>();
  let snapshot: GemieAskLauncherState | null = null;
  return {
    subscribe(listener: Notify) {
      indicators.add(listener);
      if (indicators.size === 1) for (const notify of presence) notify();
      return () => {
        indicators.delete(listener);
        if (!indicators.size) for (const notify of presence) notify();
      };
    },
    subscribePresence(listener: Notify) {
      presence.add(listener);
      return () => {
        presence.delete(listener);
      };
    },
    visible: () => indicators.size !== 0,
    read: () => snapshot,
    publish(next: GemieAskLauncherState | null) {
      if (snapshot === next) return;
      snapshot = next;
      for (const notify of indicators) notify();
    },
  };
}

export type AskLauncher = ReturnType<typeof createAskLauncher>;
export const AskLauncherContext = createContext<AskLauncher | null>(null);

/**
 * Register a visible way back into Alia, with a hang-up action when a call is minimized.
 * Pass `visible: false` while the button is off screen, including an inactive navigation tab.
 */
export function useAskGemieLauncher({
  visible = true,
}: {
  visible?: boolean;
} = {}): GemieAskLauncherState | null {
  const launcher = useContext(AskLauncherContext);
  if (!launcher) throw new Error('useAskGemieLauncher must be used within a GemieAskProvider');
  return useSyncExternalStore(
    visible ? launcher.subscribe : ignore,
    visible ? launcher.read : none,
    none,
  );
}
