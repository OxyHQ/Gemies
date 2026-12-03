import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import { TypingDots } from '@oxy.so/bloom/chat-indicators';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Text, View } from 'react-native';
import { ALIA_GEMIE_ID, canonicalGemieId, isDirectGemie } from '../../lib/alia-gemie';
import { messageText } from '../../lib/content-utils';
import { useLabels } from '../../lib/labels';
import {
  ALIA_LEAD,
  type GemieChatParticipants,
  type GemieParticipant,
  participantOf,
} from '../../lib/participants';
import type { ActorActivityEntry } from '../../realtime/activity';
import type { Message } from '../../runtime/types';

function findParticipant(
  agentId: string | null,
  participants: GemieChatParticipants | undefined,
  messages: readonly Message[],
) {
  if (canonicalGemieId(agentId) === ALIA_GEMIE_ID) return ALIA_LEAD;
  if (!participants?.leadPending && participants?.lead.id === agentId) return participants.lead;
  const joined = participants?.joined.find((participant) => participant.id === agentId);
  if (joined) return joined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const info = messages[index]?.agentInfo;
    if (info?.id === agentId) return participantOf(info);
  }
  return undefined;
}

type StreamActivities = ReadonlyMap<string, ActorActivityEntry | null>;

function streamActivities(
  messages: readonly Message[],
  participants?: GemieChatParticipants,
  defaultAuthor?: GemieParticipant,
  conversationId?: string,
): StreamActivities {
  const fallback = defaultAuthor ?? (participants?.leadPending ? undefined : participants?.lead);
  const local = new Map<string, ActorActivityEntry | null>();
  for (const message of messages) {
    if (message.role !== 'assistant' || !message.isStreaming || message.turnOutcome) continue;
    const agentId = message.agentInfo?.id ?? participants?.directGemieId ?? fallback?.id ?? null;
    const canonical = canonicalGemieId(agentId);
    if (!isDirectGemie(agentId, participants?.directGemieId)) continue;
    const tool = message.toolInvocations?.find((invocation) => invocation.state !== 'result');
    if (!tool && !messageText(message).trim()) {
      if (!local.has(canonical)) local.set(canonical, null);
      continue;
    }
    local.set(canonical, {
      conversationId: conversationId ?? null,
      sessionId: null,
      agentId,
      name: message.agentInfo?.name ?? (fallback?.id === agentId ? fallback.name : null),
      state: tool ? 'tool' : 'writing',
      tool: tool?.toolName ?? null,
    });
  }
  return local;
}

function mergeActivities(
  activity: readonly ActorActivityEntry[],
  local: StreamActivities,
): readonly ActorActivityEntry[] {
  if (local.size === 0) return activity;
  const seen = new Set<string>();
  const merged = activity.map((entry) => {
    const actor = canonicalGemieId(entry.agentId);
    seen.add(actor);
    const live = local.get(actor);
    // A call on the current reply may arrive before the socket changes phase.
    return live?.state === 'tool' && entry.state === 'writing' ? live : entry;
  });
  for (const [actor, entry] of local) {
    if (entry && !seen.has(actor)) merged.push(entry);
  }
  return merged;
}

/** A local message can supply its writer or running tool while socket activity is unavailable. */
export function withStreamWriting(
  activity: readonly ActorActivityEntry[],
  messages: readonly Message[],
  participants?: GemieChatParticipants,
  defaultAuthor?: GemieParticipant,
  conversationId?: string,
): readonly ActorActivityEntry[] {
  return mergeActivities(
    activity,
    streamActivities(messages, participants, defaultAuthor, conversationId),
  );
}

interface ActivityObservation {
  conversationId: string | undefined;
  live: StreamActivities;
  suppressed: ReadonlySet<string>;
}

/** A terminal local reply ends its observed writing phase without waiting for the socket's idle. */
export function useStreamWriting(
  activity: readonly ActorActivityEntry[],
  messages: readonly Message[],
  participants?: GemieChatParticipants,
  defaultAuthor?: GemieParticipant,
  conversationId?: string,
): readonly ActorActivityEntry[] {
  const local = useMemo(
    () => streamActivities(messages, participants, defaultAuthor, conversationId),
    [messages, participants, defaultAuthor, conversationId],
  );
  const observed = useRef<ActivityObservation | null>(null);
  const previous = observed.current?.conversationId === conversationId ? observed.current : null;
  const suppressed = new Set<string>();
  const visible = activity.filter((entry) => {
    const actor = canonicalGemieId(entry.agentId);
    if (
      entry.state !== 'writing' ||
      local.has(actor) ||
      (!previous?.live.has(actor) && !previous?.suppressed.has(actor))
    ) {
      return true;
    }
    // Ignore repeated heartbeats of the same phase. Idle, a different phase, or a
    // new local reply releases it. Historic messages alone never suppress remote activity.
    suppressed.add(actor);
    return false;
  });
  useLayoutEffect(() => {
    observed.current = { conversationId, live: local, suppressed };
  });
  return mergeActivities(suppressed.size === 0 ? activity : visible, local);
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
  const directGemieId = participants?.directGemieId;
  const visible =
    directGemieId === undefined
      ? activity
      : activity.filter((entry) => isDirectGemie(entry.agentId, directGemieId));
  if (visible.length === 0) return null;

  return (
    <View style={styles.list}>
      {visible.map((entry) => {
        const participant = findParticipant(entry.agentId, participants, messages);
        const name = participant?.name ?? entry.name;
        const writing = entry.state === 'writing';
        const label = labels.activity(name, entry.state);
        return (
          <View key={entry.agentId ?? 'alia'} style={styles.row}>
            <View
              style={styles.avatar}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {participant ? (
                <AgentAvatar character={participant.character} size={20} portrait />
              ) : null}
            </View>
            <Text style={styles.label} accessibilityLiveRegion="polite" aria-live="polite">
              {writing
                ? label
                    .trimEnd()
                    .replace(/(?:…|\.{3})$/, '')
                    .trimEnd()
                : label}
            </Text>
            {writing ? <TypingDots size={4} testID="gemie-writing-dots" /> : null}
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
    paddingTop: 10,
    paddingBottom: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
  },
  avatar: { width: 20, height: 20, flexShrink: 0 },
  label: {
    color: t.mutedForeground,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
}));
