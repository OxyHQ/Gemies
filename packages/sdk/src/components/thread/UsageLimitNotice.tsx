import { Notification } from '@oxy.so/bloom/notification';
import React, { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { useLabels } from '../../lib/labels';
import { GEMIES_WEB_ORIGIN } from '../../lib/origins';
import type { UsageLimitError } from '../../runtime/usage-limit-error';

interface UsageLimitNoticeProps {
  error: UsageLimitError;
  /** Put the notice away: the composer opens again with the person's words still in it. */
  onDismiss: () => void;
}

/** `m:ss`, the clock a wait is told in. */
function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return `${m}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Where the person fixes the limit: credits and plans live on the Gemies web app, in every host. */
export function usageLimitUrl(error: UsageLimitError): string {
  return `${GEMIES_WEB_ORIGIN}${error.isCreditsError ? '/settings/usage' : '/subscribe'}`;
}

/**
 * What the chat says when a turn is refused for a usage limit and the host drew nothing of its own.
 *
 * The refusal is not a broken send: nothing was written, the person's words are back in the
 * composer, and the notice names the limit and the way out. Out of credits or a model the plan
 * does not include, it opens the page where that is fixed; a rate limit says when to try again.
 * Dismissing it only opens the composer, so sending again is the retry and can never double the
 * message.
 */
export const UsageLimitNotice = React.memo(function UsageLimitNotice({
  error,
  onDismiss,
}: UsageLimitNoticeProps) {
  const { t } = useLabels();
  const wait = error.details.retryAfterSeconds;
  const [remaining, setRemaining] = useState(wait ?? 0);

  useEffect(() => {
    setRemaining(wait ?? 0);
    if (!wait) return;
    const timer = setInterval(() => setRemaining((left) => Math.max(left - 1, 0)), 1000);
    return () => clearInterval(timer);
  }, [wait]);

  const upgrade = error.shouldShowUpgrade;
  const title = error.isCreditsError
    ? t('usageLimit.creditsTitle')
    : error.isModelAccessError
      ? t('usageLimit.modelTitle')
      : t('usageLimit.waitTitle');
  const description = error.isCreditsError
    ? t('usageLimit.creditsDescription')
    : error.isModelAccessError
      ? t('usageLimit.modelDescription')
      : remaining > 0
        ? t('usageLimit.waitDescription', { time: clock(remaining) })
        : t('usageLimit.waitGeneric');

  return (
    <Notification
      status={upgrade ? 'warning' : 'information'}
      title={title}
      description={description}
      actions={[
        { label: t('usageLimit.dismiss'), onPress: onDismiss },
        ...(upgrade
          ? [
              {
                label: error.isCreditsError ? t('usageLimit.addCredits') : t('usageLimit.upgrade'),
                onPress: () => {
                  void Linking.openURL(usageLimitUrl(error));
                },
              },
            ]
          : []),
      ]}
      dismissible={false}
    />
  );
});
