/**
 * The conversation's participants in Bloom's TopToolbar (ADR 0020 §7).
 *
 * Who is in a conversation is known when it opens: its lead, a group's members, or the two gemies
 * of a conversation between gemies (ADR 0042). Nobody joins a chat mid-turn any more — a gemie that
 * wants something from another writes to it in their own conversation — so the top toolbar is drawn,
 * never joined. A GROUP's first message flies its members' avatars out of the empty chat into it
 * (`groupFirstSend`), Bloom's own multi-agent choreography.
 *
 * The sheet, the screen and the app share the same visual and title props.
 */

import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import { type AvatarFlightSpec, avatarJoinFlights } from '@oxy.so/bloom/avatar-flight';
import { AvatarGroup } from '@oxy.so/bloom/avatar-group';
import { TopToolbar, type TopToolbarProps } from '@oxy.so/bloom/top-toolbar';
import { memo, useMemo } from 'react';
import { View } from 'react-native';
import { ANCHORS, useGemieFlights } from '../lib/flights';
import { hasAgentAvatar } from '../lib/alia-gemie';
import type { GemieChatParticipants, GemieParticipant } from '../lib/participants';

/** How long the answering member's avatar takes to land on its reply. */
const REPLY_LANDING_MS = 800;
/** The vector artwork has a transparent margin around its silhouette. */
const TOP_TOOLBAR_AVATAR_SIZE = 80;

/**
 * A group's first message, as Bloom's multi-agent chat flies it: the member that answers first
 * lands on its reply (`reply:<id>`), the others merge into the top toolbar's participants. Each leaves
 * the `empty:<id>` anchor the group's welcome draws.
 */
export function groupFirstSend(members: readonly GemieParticipant[]): AvatarFlightSpec[] {
  const [responder, ...waiting] = members;
  if (responder === undefined) return [];
  const joined = avatarJoinFlights(waiting.filter(hasAgentAvatar), {
    from: (member) => `empty:${member.id}`,
    to: ANCHORS.profile,
    character: (member) => member.character,
  });
  if (!hasAgentAvatar(responder)) return joined;
  return [
    {
      key: responder.id,
      character: responder.character,
      from: `empty:${responder.id}`,
      to: ANCHORS.reply(responder.id),
      duration: REPLY_LANDING_MS,
    },
    ...joined,
  ];
}

export interface GemieParticipantsTitleOptions {
  /** A named group's title, or a fallback when its profiles are unavailable. */
  title?: string;
  /** Opens the participants' profile from the whole identity. */
  onPress?: () => void;
  titleAccessibilityLabel?: string;
}

type GemieParticipantsTitleProps = Pick<
  TopToolbarProps,
  | 'title'
  | 'titleVisual'
  | 'titleAppearance'
  | 'titleLayout'
  | 'titleAlign'
  | 'titleReveal'
  | 'titleAccessibilityLabel'
  | 'onPressTitle'
>;

function visibleMembers(
  participants: GemieChatParticipants | null | undefined,
): GemieParticipant[] {
  if (!participants || participants.leadPending) return [];
  return participants.directGemieId === undefined
    ? [participants.lead, ...participants.joined]
    : [participants.lead];
}

/** Spread this identity into an existing TopToolbar. Its host supplies the navigation and actions. */
export function gemieParticipantsTitle(
  participants: GemieChatParticipants | null | undefined,
  { title, onPress, titleAccessibilityLabel }: GemieParticipantsTitleOptions = {},
): GemieParticipantsTitleProps {
  const members = visibleMembers(participants);
  const hasVisual = members.some(hasAgentAvatar);
  const label = title?.trim() || members.map(({ name }) => name).join(' + ') || undefined;
  return {
    title: label,
    titleVisual:
      hasVisual && participants ? (
        <GemieParticipantsVisual participants={participants} />
      ) : undefined,
    titleAppearance: 'capsule',
    titleLayout: hasVisual ? 'stacked' : 'inline',
    titleAlign: 'center',
    titleReveal: 'always',
    titleAccessibilityLabel: titleAccessibilityLabel ?? label,
    onPressTitle: members.length > 0 ? onPress : undefined,
  };
}

export interface GemieParticipantsProps extends GemieParticipantsTitleOptions {
  participants: GemieChatParticipants;
}

/** A standalone participants top toolbar. Use gemieParticipantsTitle inside another TopToolbar. */
export const GemieParticipants = memo(function GemieParticipants({
  participants,
  ...options
}: GemieParticipantsProps) {
  return (
    <TopToolbar
      {...gemieParticipantsTitle(participants, options)}
      onBack={null}
      sticky={false}
      safeArea={false}
    />
  );
});

const GemieParticipantsVisual = memo(function GemieParticipantsVisual({
  participants,
}: {
  participants: GemieChatParticipants;
}) {
  const flights = useGemieFlights();
  const members = useMemo(
    () => visibleMembers(participants).filter(hasAgentAvatar),
    [participants],
  );
  const [lead] = members;
  return (
    <View
      ref={flights?.anchor(ANCHORS.profile)}
      collapsable={false}
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ opacity: flights?.isLanding(ANCHORS.profile) ? 0 : 1 }}
      testID="gemie-participants-visual"
    >
      {lead && members.length === 1 ? (
        <AgentAvatar character={lead.character} size={TOP_TOOLBAR_AVATAR_SIZE} />
      ) : (
        <AvatarGroup
          layout="conversation"
          items={members.map(({ id, name, character }) => ({ id, name, character, kind: 'bot' }))}
          size={TOP_TOOLBAR_AVATAR_SIZE}
          overflow="count"
        />
      )}
    </View>
  );
});
