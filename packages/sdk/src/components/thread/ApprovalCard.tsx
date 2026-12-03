import { Button } from '@oxy.so/bloom/button';
import { Notification } from '@oxy.so/bloom/notification';
import { Muted } from '@oxy.so/bloom/typography';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import {
  approvalOptionLabel,
  orderedApprovalOptions,
  type ApprovalEntry,
  type ApprovalGrant,
} from '../../runtime/approvals';
import type { ApprovalActions } from '../../runtime/use-approval-actions';

/**
 * A coding CLI asking its own user for permission to run something on their computer, in the
 * conversation (Gemies ADR 0043 §5): who is asking, what for, and the answers it offers. The CLI
 * waits for the person; once answered the card shrinks to one line saying how it ended.
 *
 * This is the CLI's prompt to the person who runs it, not a permission Gemies or Oxy asks for. The
 * composer shows the same question in a compact bar; both answer through the same actions, so a
 * question answered in one is answered in both.
 */
export const ApprovalCards = React.memo(function ApprovalCards({
  approvals,
}: {
  approvals: ApprovalActions;
}) {
  return (
    <>
      {approvals.entries.map((entry) => (
        <ApprovalCard key={entry.requestId} entry={entry} approvals={approvals} />
      ))}
      {approvals.grants.map((grant) => (
        <ApprovalGrantRow key={grant.id} grant={grant} approvals={approvals} />
      ))}
    </>
  );
});

function ApprovalCard({ entry, approvals }: { entry: ApprovalEntry; approvals: ApprovalActions }) {
  const { t } = useLabels();

  if (entry.outcome !== 'pending') {
    const line = t(
      entry.auto ? 'chat.approval.resolved.auto' : `chat.approval.resolved.${entry.outcome}`,
      { tool: entry.tool },
    );
    return (
      <View style={styles.resolved} accessibilityRole="text">
        <Muted>{entry.feedback ? `${line} · “${entry.feedback}”` : line}</Muted>
      </View>
    );
  }

  const description = [
    entry.summary,
    approvals.failed.has(entry.requestId) ? t('chat.approval.sendFailed') : undefined,
  ]
    .filter(Boolean)
    .join('\n');
  const sending = approvals.sending.has(entry.requestId);
  return (
    <Notification
      status="warning"
      title={t('chat.approval.title', { agent: approvals.agentName, tool: entry.tool })}
      description={description === '' ? undefined : description}
      // While an answer is on its way there is nothing to press: a second tap must not send another.
      actions={
        approvals.canAnswer && !sending
          ? orderedApprovalOptions(entry.options).map((option) => ({
              label: approvalOptionLabel(option, t),
              onPress: () => void approvals.decide(entry, option.kind, { optionId: option.id }),
              ...(option.kind === 'allow' ? {} : { appearance: 'subtle' as const }),
              ...(option.kind === 'cancel' ? { tone: 'danger' as const } : {}),
            }))
          : undefined
      }
      dismissible={false}
    />
  );
}

/** What the person allowed for the session, with the way to take it back. */
function ApprovalGrantRow({
  grant,
  approvals,
}: {
  grant: ApprovalGrant;
  approvals: ApprovalActions;
}) {
  const { t } = useLabels();
  return (
    <View style={styles.grant}>
      <Muted style={styles.grantText} numberOfLines={1}>
        {`${t('chat.approval.grant', { tool: grant.tool })}: ${grant.target}`}
      </Muted>
      <Button
        size="xs"
        appearance="plain"
        tone="neutral"
        onPress={() => void approvals.revokeGrant(grant.id)}
      >
        {t('chat.approval.revoke')}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  resolved: { paddingHorizontal: 16, paddingVertical: 4 },
  grant: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 2,
  },
  grantText: { flexShrink: 1 },
});
