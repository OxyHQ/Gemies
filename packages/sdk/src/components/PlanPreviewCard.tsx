import { Button } from '@oxy.so/bloom/button';
import { Card, CardBody, CardHeader, CardTitle } from '@oxy.so/bloom/card';
import { Collapsible } from '@oxy.so/bloom/collapsible';
import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import { RiArrowUpSLine } from '@oxy.so/bloom/icons/RiArrowUpSLine';
import { RiDownload2Line } from '@oxy.so/bloom/icons/RiDownload2Line';
import { RiFileCopyLine } from '@oxy.so/bloom/icons/RiFileCopyLine';
import { RiListCheck3 } from '@oxy.so/bloom/icons/RiListCheck3';
import { Item } from '@oxy.so/bloom/item';
import { createTokenStyles, useTheme } from '@oxy.so/bloom/theme';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@oxy.so/bloom/typography';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { planPreviewEnter } from '../animations';
import { copyText } from '../lib/clipboard';
import { useLabels } from '../lib/labels';
import { planMarkdown } from '../lib/plan-markdown';
import { deliverMarkdownFile } from '../runtime/markdown-file';
import { exportFilename } from '../runtime/thread/conversation-export';
import type { PlanStep } from '../types';

interface PlanPreviewCardProps {
  steps: PlanStep[];
}

/**
 * The plan the agent shows before it works. It is only shown: the agent does not wait on it, and
 * nobody is asked to approve it. The person can fold it away (remembered for as long as this card
 * is mounted), copy it, or take it as a Markdown file.
 */
export function PlanPreviewCard({ steps }: PlanPreviewCardProps) {
  const styles = useStyles();
  const { planTitle, t } = useLabels();
  const { colors } = useTheme();
  const [open, setOpen] = useState(true);

  const copy = () => void copyText(planMarkdown(planTitle, steps), t);
  const download = () => {
    deliverMarkdownFile(
      exportFilename('plan', new Date()),
      planMarkdown(planTitle, steps),
      planTitle,
    ).catch(() => toast.error(t('planCard.downloadFailed')));
  };

  return (
    <Animated.View entering={planPreviewEnter} style={styles.card}>
      <Card appearance="outline">
        <CardHeader>
          <View style={styles.titleRow}>
            <RiListCheck3 width={16} height={16} fill={colors.icon} />
            <CardTitle style={styles.title}>{planTitle}</CardTitle>
            <Button
              size="xs"
              appearance="plain"
              tone="neutral"
              iconOnly
              icon={RiFileCopyLine}
              accessibilityLabel={t('planCard.copy')}
              onPress={copy}
            />
            <Button
              size="xs"
              appearance="plain"
              tone="neutral"
              iconOnly
              icon={RiDownload2Line}
              accessibilityLabel={t('planCard.download')}
              onPress={download}
            />
            <Button
              size="xs"
              appearance="plain"
              tone="neutral"
              iconOnly
              icon={open ? RiArrowUpSLine : RiArrowDownSLine}
              accessibilityLabel={t(open ? 'planCard.collapse' : 'planCard.expand')}
              aria-expanded={open}
              onPress={() => setOpen((current) => !current)}
            />
          </View>
        </CardHeader>
        <Collapsible open={open}>
          <CardBody>
            {steps.map((step, index) => (
              <Item
                // A plan has no ids and its steps never reorder: the position is the identity.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={index}
                density="compact"
                leading={<Text style={styles.stepNumber}>{index + 1}</Text>}
                title={step.action}
                subtitle={step.description || undefined}
              />
            ))}
          </CardBody>
        </Collapsible>
      </Card>
    </Animated.View>
  );
}

const useStyles = createTokenStyles((t) => ({
  card: { marginVertical: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1 },
  stepNumber: {
    width: 20,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: 700,
    color: t.mutedForeground,
    lineHeight: 16,
  },
}));
