import { useAiChatShell } from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { RiMenuLine } from '@oxy.so/bloom/icons/RiMenuLine';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { memo } from 'react';
import type { GemieChatParticipants } from '../lib/participants';
import { gemieParticipantsTitle, type GemieParticipantsTitleOptions } from './GemieParticipants';

export interface GemieParticipantsHeaderProps extends GemieParticipantsTitleOptions {
  participants: GemieChatParticipants;
}

/** The participants and the compact chat shell's navigation and panel controls. */
export const GemieParticipantsHeader = memo(function GemieParticipantsHeader({
  participants,
  ...options
}: GemieParticipantsHeaderProps) {
  const shell = useAiChatShell();
  return (
    <PageHeader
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
      scrim="none"
      sticky={false}
      safeArea={false}
    />
  );
});
