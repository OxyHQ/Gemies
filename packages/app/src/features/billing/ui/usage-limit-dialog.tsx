import { useState, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Dialog, type DialogAction } from '@oxy.so/bloom/dialog';
import { IconCircle } from '@oxy.so/bloom/icon-circle';
import { RiBankCardLine } from '@oxy.so/bloom/icons/RiBankCardLine';
import { RiFlashlightLine } from '@oxy.so/bloom/icons/RiFlashlightLine';
import { RiLockLine } from '@oxy.so/bloom/icons/RiLockLine';
import { RiTimeLine } from '@oxy.so/bloom/icons/RiTimeLine';
import { PROVIDER_USAGE_LIMIT_TYPE, type UsageLimitError } from '@gemies/sdk/model';
import { useTranslation } from '@/shared/i18n/use-translation';

interface UsageLimitDialogProps {
  error: UsageLimitError | null;
  onDismiss: () => void;
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** The clock time of a reset, with its day when that is not today. */
function formatResetTime(resetsAt: string | undefined, locale: string): string | null {
  const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(locale, {
    ...(today ? {} : { weekday: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function UsageLimitDialog({ error, onDismiss }: UsageLimitDialogProps) {
  const router = useRouter();
  const { t, locale } = useTranslation();
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    if (!error?.details.retryAfterSeconds) {
      setCountdown(0);
      return;
    }
    setCountdown(error.details.retryAfterSeconds);
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [error]);

  if (!error) return null;

  const isCredits = error.isCreditsError;
  const isModelAccess = error.isModelAccessError;
  const showUpgrade = error.shouldShowUpgrade;

  const handleUpgrade = () => {
    onDismiss();
    router.push('/(biglayout)/subscribe');
  };

  const handleBuyCredits = () => {
    onDismiss();
    router.push('/(app)/settings/usage');
  };

  /** The plan's rolling usage window: wait it out, or move to a bigger plan. */
  const isWindow = error?.details.limitType === 'usage_window';
  /** The model provider's own limit: no plan of ours lifts it, only the reset. */
  const isProvider = error.details.limitType === PROVIDER_USAGE_LIMIT_TYPE;
  const resetTime = formatResetTime(error.details.resetsAt, locale);
  /** The server kept the message and answers it after the reset. */
  const autoResumeAt = error.details.autoResume ? resetTime : null;

  // Title
  let title: string;
  if (isWindow) {
    title = t('usageLimit.windowTitle');
  } else if (isProvider) {
    title = t('usageLimit.providerTitle');
  } else if (isModelAccess) {
    title = t('usageLimit.modelLockedTitle');
  } else if (isCredits) {
    title = t('usageLimit.outOfCreditsTitle');
  } else if (showUpgrade) {
    title = t('usageLimit.limitReachedTitle');
  } else {
    title = t('usageLimit.slowDownTitle');
  }

  // Description
  let description: string;
  if (autoResumeAt !== null) {
    description = t('usageLimit.autoResumeDescription', { time: autoResumeAt });
  } else if (isProvider && resetTime !== null) {
    description = t('usageLimit.providerDescription', { time: resetTime });
  } else if (isWindow) {
    description =
      countdown > 0
        ? t('usageLimit.windowDescription', { time: formatCountdown(countdown) })
        : t('usageLimit.windowFreed');
  } else if (isModelAccess) {
    description = t('usageLimit.modelLockedDesc');
  } else if (isCredits) {
    description = t('usageLimit.outOfCreditsDescription');
  } else if (showUpgrade) {
    description = t('usageLimit.limitReachedDescription');
  } else {
    description =
      countdown > 0
        ? t('usageLimit.slowDownDescription', { time: formatCountdown(countdown) })
        : t('usageLimit.slowDownGeneric');
  }

  // Every former footer button was a plain button, so the whole branch becomes
  // a declarative action list. `color: 'cancel'` dismisses on its own, which is
  // what `onClose` already routes to `onDismiss`.
  const waiting: DialogAction = {
    label: t('usageLimit.tryAgainIn', { time: formatCountdown(countdown) }),
    color: 'cancel',
    disabled: true,
  };
  const upgrade: DialogAction = { label: t('usageLimit.upgradePlan'), onPress: handleUpgrade };
  const gotIt: DialogAction = { label: t('usageLimit.gotIt'), color: 'cancel' };
  const actions: DialogAction[] = isProvider
    ? [gotIt]
    : isWindow
      ? [
          upgrade,
          autoResumeAt !== null
            ? gotIt
            : countdown > 0
              ? waiting
              : { label: t('usageLimit.tryAgain'), color: 'cancel' },
        ]
      : isModelAccess
        ? [upgrade, gotIt]
        : isCredits
          ? [
              upgrade,
              { label: t('usageLimit.buyCredits'), color: 'cancel', onPress: handleBuyCredits },
            ]
          : showUpgrade
            ? [
                upgrade,
                countdown > 0 ? waiting : { label: t('usageLimit.tryAgain'), color: 'cancel' },
              ]
            : [countdown > 0 ? waiting : gotIt];

  // What stands between the person and the next reply: the plan, the credits,
  // the plan's limit, or only a moment's wait.
  const icon = isModelAccess
    ? RiLockLine
    : isCredits
      ? RiBankCardLine
      : showUpgrade
        ? RiFlashlightLine
        : RiTimeLine;

  return (
    <Dialog
      open={!!error}
      onClose={onDismiss}
      placement={{ base: 'bottom', md: 'center' }}
      title={title}
      description={description}
      actions={actions}
    >
      <View style={styles.container}>
        <IconCircle icon={icon} size="lg" />
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center' },
});
