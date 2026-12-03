import { Badge } from '@oxy.so/bloom/badge';
import { Button } from '@oxy.so/bloom/button';
import { Card, CardBody } from '@oxy.so/bloom/card';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { ActionApproval, ConversationActionApprovals } from '../../runtime/action-approvals';

export function ActionApprovalCard({
  entry,
  decide,
}: {
  entry: ActionApproval;
  decide: ConversationActionApprovals['decide'];
}) {
  const { t } = useLabels();
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [decided, setDecided] = useState(false);

  async function submit(decision: 'approve' | 'reject') {
    if (inFlight.current || entry.status !== 'pending') return;
    inFlight.current = true;
    setSending(true);
    setError(false);
    try {
      await decide(entry.id, decision);
      setDecided(true);
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <Card>
      <CardBody>
        <View style={styles.body}>
          <View style={styles.header}>
            <Text variant="title-1-medium">{entry.preview.title}</Text>
            <Badge>
              {t(
                entry.status === 'executed' && entry.preview.action === 'send'
                  ? 'chat.actionApproval.sent'
                  : `chat.actionApproval.status.${entry.status}`,
              )}
            </Badge>
          </View>
          {entry.preview.fields.map(({ name, label, value }) => (
            <View key={name}>
              <Muted>{label}</Muted>
              <Text selectable>{value}</Text>
            </View>
          ))}
          {entry.status === 'pending' ? (
            <View style={styles.buttons}>
              <Button
                appearance="outline"
                tone="neutral"
                size="sm"
                disabled={sending || decided}
                onPress={() => void submit('reject')}
              >
                {t('chat.actionApproval.reject')}
              </Button>
              <Button
                size="sm"
                disabled={sending || decided}
                onPress={() => void submit('approve')}
              >
                {t(
                  entry.preview.action === 'send'
                    ? 'chat.actionApproval.send'
                    : 'chat.actionApproval.approve',
                )}
              </Button>
            </View>
          ) : null}
          {error ? <Muted>{t('chat.actionApproval.decisionFailed')}</Muted> : null}
          {entry.error ? <Muted>{entry.error}</Muted> : null}
        </View>
      </CardBody>
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  buttons: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
});
