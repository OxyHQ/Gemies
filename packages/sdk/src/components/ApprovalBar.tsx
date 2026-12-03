import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import React, { useMemo } from 'react';
import { Platform, View } from 'react-native';
import {
  APPROVAL_SHORTCUT_KEYS,
  type ApprovalShortcutActions,
  useApprovalShortcuts,
} from '../hooks/useApprovalShortcuts';
import { useLabels } from '../lib/labels';
import {
  approvalOptionLabel,
  optionOfKind,
  orderedApprovalOptions,
  type ApprovalDecision,
} from '../runtime/approvals';
import type { ApprovalActions } from '../runtime/use-approval-actions';

const SHORTCUT_OF: Partial<Record<ApprovalDecision, string>> = {
  allow: APPROVAL_SHORTCUT_KEYS.approve,
  allow_session: APPROVAL_SHORTCUT_KEYS.approveForSession,
  deny: APPROVAL_SHORTCUT_KEYS.decline,
};

/**
 * The CLI's question, compact, above the composer where the person is about to type (ADR 0043 §5):
 * who asks and what it would run, the answers, and — said plainly — that writing a reply below
 * declines it and tells the agent why. On web the keys answer too (`useApprovalShortcuts`).
 *
 * The thread shows the same question as a card in the timeline; both answer through the same
 * actions, so one answered here is answered there.
 */
export const ApprovalBar = React.memo(function ApprovalBar({
  approvals,
  isFocused = true,
}: {
  approvals: ApprovalActions;
  /** False for a chat kept mounted under another screen: it must not hear the keyboard. */
  isFocused?: boolean;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const { pending: entry, decide, sending, failed, canAnswer } = approvals;
  const busy = entry !== undefined && sending.has(entry.requestId);

  const shortcuts = useMemo<ApprovalShortcutActions | undefined>(() => {
    if (!entry || !canAnswer || busy || !isFocused) return undefined;
    const answer = (kind: ApprovalDecision) => {
      const option = optionOfKind(entry, kind);
      return option ? () => void decide(entry, kind, { optionId: option.id }) : undefined;
    };
    return {
      approve: answer('allow'),
      approveForSession: answer('allow_session'),
      // The way out is a no: declining, or stopping when that is all the question offers.
      decline: answer('deny') ?? answer('cancel'),
    };
  }, [entry, canAnswer, busy, decide, isFocused]);
  useApprovalShortcuts(shortcuts);

  if (!entry) return null;
  const waiting = approvals.entries.filter((e) => e.outcome === 'pending').length;
  const hasKeys = Platform.OS === 'web' && isFocused;

  return (
    <View
      style={styles.bar}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      aria-live="polite"
    >
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          {t('chat.approval.bar.title', { agent: approvals.agentName, tool: entry.tool })}
          {waiting > 1 ? ` · ${t('chat.approval.bar.more', { count: waiting - 1 })}` : ''}
        </Text>
        {entry.summary ? (
          <Text style={styles.summary} numberOfLines={2}>
            {entry.summary}
          </Text>
        ) : null}
        <Text style={styles.hint}>
          {failed.has(entry.requestId)
            ? t('chat.approval.sendFailed')
            : t('chat.approval.bar.replyHint', { agent: approvals.agentName })}
        </Text>
      </View>
      {canAnswer && !busy ? (
        <View style={styles.actions}>
          {orderedApprovalOptions(entry.options).map((option) => (
            <Button
              key={option.id}
              size="xs"
              appearance={option.kind === 'allow' ? 'solid' : 'subtle'}
              tone={option.kind === 'cancel' ? 'danger' : undefined}
              onPress={() => void decide(entry, option.kind, { optionId: option.id })}
              trailing={
                hasKeys && SHORTCUT_OF[option.kind] && option.label === undefined ? (
                  <Text style={styles.key}>{SHORTCUT_OF[option.kind]}</Text>
                ) : undefined
              }
            >
              {approvalOptionLabel(option, t)}
            </Button>
          ))}
        </View>
      ) : null}
    </View>
  );
});

const useStyles = createTokenStyles((t) => ({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: t.popover,
  },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 200, gap: 2 },
  title: { fontSize: 14, fontWeight: 600, color: t.foreground, lineHeight: 20 },
  summary: { fontSize: 13, color: t.foreground, lineHeight: 18, fontFamily: 'monospace' },
  hint: { fontSize: 12, color: t.mutedForeground, lineHeight: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  key: { fontSize: 11, color: t.mutedForeground, lineHeight: 14 },
}));
