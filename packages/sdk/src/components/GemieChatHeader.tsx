import { Button } from '@oxy.so/bloom/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import { RiDeleteBin6Line } from '@oxy.so/bloom/icons/RiDeleteBin6Line';
import { RiMoreFill } from '@oxy.so/bloom/icons/RiMoreFill';
import { GemieVoiceButton } from './GemieVoiceButton';
import { RiShare2Line } from '@oxy.so/bloom/icons/RiShare2Line';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { memo, type ReactNode } from 'react';
import { useLabels } from '../lib/labels';
import { isGemieCall } from '../lib/alia-gemie';
import type { GemieChatParticipants } from '../lib/participants';
import { gemieParticipantsTitle } from './GemieParticipants';

export interface GemieChatHeaderProps {
  /** The chat has messages: there is something to share and to clear. */
  hasMessages: boolean;
  /** Who is in the conversation (`GemieChatState.participants`): the bar's title. */
  participants: GemieChatParticipants;
  /** The name of a named group. */
  title?: string;
  /** Clears the conversation, from the menu. */
  onClear: () => void;
  /** Draws the back button at the start of the bar; omit where there is nowhere to go back to. */
  onBack?: () => void;
  /** Draws the share button, once there is a conversation; omit where the host cannot share. */
  onShare?: () => void;
  /** Starts the chat's live call. Omitted for text-only conversations. */
  startVoice?: () => void;
  /** The call action is visible but cannot be used yet. */
  voiceBusy?: boolean;
  /** More rows for the menu (`DropdownMenuItem`s), before Clear. */
  menu?: ReactNode;
  /** The host's own start content instead of the back button, e.g. a navigation drawer's menu. */
  leading?: ReactNode;
  /** The host's own actions, before share and the menu. */
  trailing?: ReactNode;
  /** Opens the participants' profile from the identity. */
  onProfilePress?: () => void;
}

/**
 * The chat's top bar: Bloom's `PageHeader`, set up as the shell sets it up for the
 * agents' screens (inline, no scrim, no safe area). The participants are its title only once
 * there is a conversation: the empty chat already shows the lead's avatar beside its greeting,
 * so the bar carries just its buttons until then.
 */
export const GemieChatHeader = memo(function GemieChatHeader({
  hasMessages,
  participants,
  title,
  onClear,
  onBack,
  onShare,
  startVoice,
  voiceBusy,
  menu,
  leading,
  trailing,
  onProfilePress,
}: GemieChatHeaderProps) {
  const labels = useLabels();
  // Share and the menu act on a conversation. With none there is nothing for them to do, and a
  // bar of dimmed buttons over the empty chat is chrome with no job: no bar at all, unless the
  // host brought content of its own (a back button to somewhere, a drawer's menu).
  const call = isGemieCall(participants.directGemieId) ? startVoice : undefined;
  if (!hasMessages && !onBack && leading === undefined && trailing === undefined && !call)
    return null;
  return (
    <PageHeader
      {...gemieParticipantsTitle(hasMessages ? participants : null, {
        title: hasMessages ? title : undefined,
        onPress: onProfilePress,
      })}
      leading={leading}
      onBack={leading != null ? null : (onBack ?? null)}
      backLabel={labels.back}
      actions={
        <>
          {trailing}
          {hasMessages ? (
            <Button.Group accessibilityLabel={labels.chatActions}>
              {onShare ? (
                <Button
                  iconOnly
                  leadingIcon={RiShare2Line}
                  accessibilityLabel={labels.share}
                  onPress={onShare}
                />
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild label={labels.more}>
                  <Button iconOnly leadingIcon={RiMoreFill} accessibilityLabel={labels.more} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {menu}
                  <DropdownMenuItem
                    tone="danger"
                    leading={<RiDeleteBin6Line width={16} height={16} />}
                    onPress={onClear}
                  >
                    {labels.clear}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </Button.Group>
          ) : null}
          {call ? (
            <GemieVoiceButton
              agentId={participants.directGemieId}
              onPress={call}
              disabled={voiceBusy}
            />
          ) : null}
        </>
      }
      scrim="none"
      sticky={false}
      safeArea={false}
    />
  );
});
