import {
  getHostedSettingsPanel,
  HostedSettingsPanel,
} from '@/shared/ui/hosted-settings-panel.native';
import type { GeneralSettingsProps } from './GeneralSettings.bloom';

export function GeneralSettingsSurface(props: GeneralSettingsProps) {
  const Island = getHostedSettingsPanel('GeneralSettings');
  if (!Island) {
    const fallback =
      require('./general-settings-fallback') as typeof import('./general-settings-fallback');
    return <fallback.GeneralSettingsSurface {...props} />;
  }
  const {
    plan,
    hapticsControl,
    logoutControl,
    onLanguage,
    onLimits,
    onAppearance,
    onAccent,
    ...settings
  } = props;
  return (
    <HostedSettingsPanel
      Island={Island}
      name="GeneralSettings"
      project={(slot) => ({
        ...settings,
        plan: plan == null ? null : slot('plan', plan, 'fill'),
        hapticsControl: slot('haptics', hapticsControl, 'fit'),
        logoutControl: logoutControl == null ? null : slot('logout', logoutControl, 'fit'),
      })}
      intent={(name, value) => {
        if (name === 'onLanguage' && value === null) onLanguage();
        if (name === 'onLimits' && value === null && plan != null) onLimits();
        if (typeof value !== 'string') return;
        if (
          name === 'onAppearance' &&
          settings.appearance.choices.some((option) => option.value === value)
        )
          onAppearance(value);
        if (name === 'onAccent' && settings.accent.choices.some((option) => option.value === value))
          onAccent(value);
      }}
    />
  );
}
