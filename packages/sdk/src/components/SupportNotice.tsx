import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../lib/labels';
import { getTextFromContent } from '../lib/content-utils';
import { AI_NOTICE_VERSION, supportCopy } from '../lib/support-notice';
import type { GemieSupportProfile } from '../runtime/support';
import type { Message } from '../runtime/types';

/** As many as a ticket takes (`POST /support/handoff`). */
const TRANSCRIPT_MESSAGES = 30;

/**
 * Under a support chat's composer, on every screen of it and for as long as it is open: that the
 * person is talking to an AI, the way to a human, and what the host adds (`GemieSupport.footer`),
 * which stands out when a limit answered (`limited`).
 */
export function SupportNotice({
  name,
  support,
  limited,
  conversationId,
  messages,
}: {
  name: string;
  support: GemieSupportProfile;
  limited: boolean;
  conversationId: string | undefined;
  messages: readonly Message[];
}) {
  const styles = useStyles();
  const { locale } = useLabels();
  const [asked, setAsked] = useState(false);
  const { footer, onRequestHuman } = support;
  const copy = supportCopy(locale, name);
  const prominent = limited || asked;
  const askHuman = () => {
    if (!onRequestHuman) return setAsked(true);
    onRequestHuman({
      agentId: support.agentId,
      conversationId,
      locale,
      aiNoticeVersion: AI_NOTICE_VERSION,
      transcript: messages
        .flatMap(({ role, content }) => {
          const words = getTextFromContent(content).trim();
          return (role === 'user' || role === 'assistant') && words !== ''
            ? [{ role, content: words }]
            : [];
        })
        .slice(-TRANSCRIPT_MESSAGES),
    });
  };
  return (
    <View style={styles.notice}>
      <Text style={styles.line}>{copy.notice}</Text>
      <Button
        appearance={prominent ? 'outline' : 'plain'}
        tone="neutral"
        size={prominent ? 'md' : 'sm'}
        onPress={askHuman}
      >
        {copy.talkToPerson}
      </Button>
      {footer ? (
        <View style={prominent ? styles.prominent : undefined}>
          {typeof footer === 'string' ? (
            <Text style={prominent ? styles.strong : styles.line}>{footer}</Text>
          ) : (
            footer
          )}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  notice: {
    width: '100%',
    maxWidth: 768,
    alignSelf: 'center',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  line: { textAlign: 'center', fontSize: 14, color: t.mutedForeground, lineHeight: 20 },
  prominent: {
    borderRadius: 16,
    backgroundColor: t.muted,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  strong: { textAlign: 'center', fontSize: 16, color: t.foreground, lineHeight: 24 },
}));
