import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { useTranslation } from '@/shared/i18n/use-translation';

/**
 * Over the composer while Gemies answers on its own account because the person's credits ran out:
 * a lighter model, tools paused. Never blocks the composer — the way out is one press away.
 */
export function CreditsFallbackBanner() {
  const { t } = useTranslation();
  const router = useRouter();
  const styles = useStyles();
  return (
    <View style={styles.bar} accessibilityRole="alert">
      <Text style={styles.label}>{t('creditsFallback.notice')}</Text>
      <Button
        appearance="subtle"
        tone="accent"
        size="xs"
        onPress={() => router.push('/(app)/settings/usage')}
      >
        {t('creditsFallback.addCredits')}
      </Button>
    </View>
  );
}

const useStyles = createTokenStyles((tokens) => ({
  bar: {
    marginHorizontal: 28,
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: tokens.popover,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  label: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    fontSize: 12,
    lineHeight: 16,
    color: tokens.mutedForeground,
  },
}));
