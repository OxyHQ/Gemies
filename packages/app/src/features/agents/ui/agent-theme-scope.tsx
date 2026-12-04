import { defaultGemie } from '@/features/agents/model/default-gemie';
import { useDefaultGemiePreference } from '@/features/agents/runtime/use-default-gemie';
import { useMyAgents } from '@/features/agents/runtime/use-my-agents';
import { activeAgentFor } from '@/features/agents/model/active-agent';
import { useEditorFollowsAgent } from '@/features/agents/runtime/use-editor-follows-agent';
import { readAgentCharacter } from '@gemies/sdk';
import { useConversations } from '@gemies/sdk/runtime';
import { usePrepareAgentPortraits } from '@oxy.so/bloom/agent-avatar';
import { resolveProfileColor } from '@oxy.so/bloom/color-presets';
import { BloomColorScope } from '@oxy.so/bloom/theme';
import { usePathname } from 'expo-router';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

/**
 * The app takes the colour of the agent you are with. On an agent's thread, or a chat that belongs
 * to one, the whole app — sidebar, header, panel and dialogs — is Bloom's theme in that agent's
 * colour: its Oxy account's `User.color`, the same preset its avatar is painted in. Everywhere else
 * the scope is a no-op and the app keeps its preset, because `BloomColorScope` with neither a preset
 * nor a seed inherits its parent (and so does an account colour Bloom does not know).
 *
 * It sits inside the conversation runtime, which is where the conversation list the chat's agent
 * is looked up in comes from.
 */
export function AgentThemeScope({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { value: preference } = useDefaultGemiePreference(pathname === '/gemies');
  const { value: agents } = useMyAgents();
  // The account list already arrives in recency order. Give the first visible
  // rows a first frame before the native drawer opens, using Bloom's idle queue.
  const recentCharacters = useMemo(
    () =>
      Platform.OS === 'web'
        ? []
        : (agents ?? [])
            .slice(0, 4)
            .map((agent) => readAgentCharacter(agent.character, agent.color)),
    [agents],
  );
  usePrepareAgentPortraits(recentCharacters);
  const { conversations } = useConversations();
  const agent = useMemo(
    () =>
      pathname === '/gemies'
        ? defaultGemie(agents, preference)
        : activeAgentFor({ pathname, agents: agents ?? [], conversations }),
    [pathname, agents, preference, conversations],
  );
  // A preset key, or a hex colour as its seed.
  const color = useMemo(() => resolveProfileColor(agent?.color), [agent?.color]);
  // The editor beside the chat edits the agent you are with: another agent's chat, another agent.
  useEditorFollowsAgent(agent?._id);

  return (
    <BloomColorScope colorPreset={color?.colorPreset} seed={color?.seed} asChild>
      <View style={styles.scope}>{children}</View>
    </BloomColorScope>
  );
}

const styles = StyleSheet.create({
  scope: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    // react-native-web's View is a stacking context (`z-index: 0`); the scope is none, so the
    // dialogs and menus inside it stack with the page's.
    ...Platform.select({ web: { zIndex: 'auto' as unknown as number } }),
  },
});
