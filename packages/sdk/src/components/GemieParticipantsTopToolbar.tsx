import { useAiChatShell } from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { RiMenuLine } from '@oxy.so/bloom/icons/RiMenuLine';
import { TopToolbar } from '@oxy.so/bloom/top-toolbar';
import { memo } from 'react';
import type { GemieChatParticipants } from '../lib/participants';
import { gemieParticipantsTitle, type GemieParticipantsTitleOptions } from './GemieParticipants';

export interface GemieParticipantsTopToolbarProps extends GemieParticipantsTitleOptions {
  participants: GemieChatParticipants;
}

/** The participants and the compact chat shell's navigation and panel controls. */
export const GemieParticipantsTopToolbar = memo(function GemieParticipantsTopToolbar({
  participants,
  ...options
}: GemieParticipantsTopToolbarProps) {
  const shell = useAiChatShell();
  return (
    <TopToolbar
      {...gemieParticipantsTitle(participants, options)}
      leading={
        shell?.compact && shell.navCollapsed && shell.hasNav ? (
          <Button.Group>
            <Button
              iconOnly
              leadingIcon={RiMenuLine}
              accessibilityLabel={shell.labels.openNavigation}
              onPress={shell.openNav}
            />
          </Button.Group>
        ) : undefined
      }
      actions={
        shell?.compact && shell.hasPanel ? (
          <Button.Group>
            <Button
              iconOnly
              leadingIcon={shell.panelIcon}
              accessibilityLabel={shell.labels.openPanel(shell.panelLabel)}
              onPress={shell.openPanel}
            />
          </Button.Group>
        ) : undefined
      }
      onBack={null}
      sticky={false}
      safeArea={false}
    />
  );
});
