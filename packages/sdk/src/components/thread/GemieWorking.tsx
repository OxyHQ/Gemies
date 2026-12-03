import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { memo } from 'react';
import { Text, View } from 'react-native';
import { readAgentCharacter } from '../../lib/agent-character';
import { ALIA_GEMIE_ID } from '../../lib/alia-gemie';
import { useLabels } from '../../lib/labels';
import { ALIA_LEAD, type GemieChatParticipants, participantOf } from '../../lib/participants';
import type { ActorActivityEntry } from '../../realtime/activity';
import type { Message } from '../../runtime/types';

function findParticipant(
  agentId: string | null,
  participants: GemieChatParticipants | undefined,
  messages: readonly Message[],
) {
  if (agentId === null || agentId === ALIA_GEMIE_ID) return ALIA_LEAD;
  if (participants?.lead.id === agentId) return participants.lead;
  const joined = participants?.joined.find((participant) => participant.id === agentId);
  if (joined) return joined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const info = messages[index]?.agentInfo;
    if (info?.id === agentId) return participantOf(info);
  }
  return undefined;
}

/** Live status for each Gemie active in the current conversation. */
export const GemieWorking = memo(function GemieWorking({
  activity,
  participants,
  messages = [],
}: {
  activity: readonly ActorActivityEntry[];
  participants?: GemieChatParticipants;
  messages?: readonly Message[];
}) {
  const styles = useStyles();
  const labels = useLabels();
  if (activity.length === 0) return null;

  return (
    <View style={styles.list}>
      {activity.map((entry) => {
        const participant = findParticipant(entry.agentId, participants, messages);
        const name = participant?.name ?? entry.name;
        return (
          <View key={entry.agentId ?? 'alia'} style={styles.row}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AgentAvatar
                character={participant?.character ?? readAgentCharacter(undefined, undefined)}
                size={20}
                portrait
              />
            </View>
            <Text style={styles.label} accessibilityLiveRegion="polite" aria-live="polite">
              {labels.activity(name, entry.state)}
            </Text>
          </View>
        );
      })}
    </View>
  );
});

const useStyles = createTokenStyles((t) => ({
  list: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 20,
    rowGap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
  },
  label: {
    color: t.mutedForeground,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
}));
