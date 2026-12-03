import { useSubscription } from '@/features/billing/runtime/use-billing';
import { useCredits } from '@/features/billing/runtime/use-credits';
import { useTranslation } from '@/shared/i18n/use-translation';
import { Button } from '@oxy.so/bloom/button';
import { useHapticsSettingRow } from '@oxy.so/bloom/preferences/haptics-setting-row';
import { formatCurrency } from '@oxy.so/bloom/locale';
import { SettingsPlanCard } from '@oxy.so/bloom/settings-modal/pages';
import { toast } from '@oxy.so/bloom/toast';
import { COLOR_PRESET_REGISTRY, useBloomTheme } from '@oxy.so/bloom/theme';
import { getNativeLanguageName } from '@oxy.so/core';
import { useAccountColorSave, useOxy } from '@oxy.so/services/ui/client';
import { useRouter } from 'expo-router';
import type { GeneralSettingsProps } from './GeneralSettings.bloom';
import { GeneralSettingsSurface } from './general-settings-surface';
import { LogoutButton } from './logout-section';
import { useAliaSettings } from './settings-context';

const MODES = ['system', 'light', 'dark'] as const;

export function GeneralSection() {
  const { mode, setMode } = useBloomTheme();
  const { colors, value: colorValue, saveColor } = useAccountColorSave();
  // Always name the currently worn colour, including the reserved Gemies brand preset.
  const colorItems = colors.includes(colorValue) ? colors : [colorValue, ...colors];
  const {
    currentLanguage,
    currentLanguages,
    showBottomSheet,
    isAuthenticated,
    user,
    activeSessionId,
  } = useOxy();
  const { afterClose, open } = useAliaSettings();
  const { data: subscription } = useSubscription();
  const { data: credits } = useCredits();
  const router = useRouter();
  const { t, locale } = useTranslation();
  const haptics = useHapticsSettingRow();
  const languages = currentLanguages.length ? currentLanguages : [currentLanguage];
  const plan = subscription?.plan;
  const price = plan && plan.price > 0 ? formatCurrency(plan.price, plan.currency, locale) : null;

  const settings: GeneralSettingsProps = {
    plan: isAuthenticated ? (
      <SettingsPlanCard
        badge={t('settings.general.currentPlan')}
        title={
          price
            ? `${plan?.name} ${price}/${plan?.billingPeriod === 'annual' ? t('settings.general.perYear') : t('settings.general.perMonth')}`
            : (plan?.name ?? t('settings.general.freePlan'))
        }
        description={
          plan ? t('settings.general.creditsPerMonth', { count: plan.creditsPerMonth }) : undefined
        }
        action={
          <Button
            size="sm"
            appearance="outline"
            tone="neutral"
            onPress={() => afterClose(() => router.push('/(biglayout)/subscribe'))}
          >
            {t('sidebar.upgradeToPro')}
          </Button>
        }
      />
    ) : null,
    limitsLabel: t('settings.general.limits'),
    creditBalance:
      credits === undefined ? null : t('settings.general.creditsLeft', { count: credits.credits }),
    manageLimits: t('settings.general.manageLimits'),
    onLimits: () => open('usage'),
    appLabel: t('settings.groups.app'),
    languageLabel: t('settings.appLanguage.title'),
    languageDescription: t('settings.appLanguage.description'),
    languages: languages.map(getNativeLanguageName).join(', '),
    onLanguage: () => afterClose(() => showBottomSheet?.('LanguageSelector')),
    appearance: {
      label: t('settings.appearance.title'),
      value: mode,
      choices: MODES.map((value) => ({ value, label: t(`settings.appearance.${value}`) })),
    },
    onAppearance: (value) => {
      const selected = MODES.find((item) => item === value);
      if (selected) setMode(selected);
    },
    accent: {
      label: t('settings.accentColor.title'),
      value: colorValue,
      choices: colorItems.map((value) => ({
        value,
        label: COLOR_PRESET_REGISTRY.find((preset) => preset.name === value)?.displayName ?? value,
      })),
    },
    onAccent: (value) => {
      const selected = colorItems.find((item) => item === value);
      if (selected && selected !== colorValue) {
        void saveColor(selected).catch(() => toast.error(t('settings.accentColor.saveFailed')));
      }
    },
    hapticsLabel: haptics.label,
    hapticsDescription: haptics.description,
    hapticsControl: <>{haptics.control}</>,
    logoutLabel: t('settings.general.logout'),
    logoutControl: isAuthenticated ? <LogoutButton /> : null,
  };
  // A chooser or mounted account action belongs to this session, including while the account changes.
  const owner = isAuthenticated ? JSON.stringify([user?.id, activeSessionId]) : 'guest';
  return <GeneralSettingsSurface key={owner} {...settings} />;
}
