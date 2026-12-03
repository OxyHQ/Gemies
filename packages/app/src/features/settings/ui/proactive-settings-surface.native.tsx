import {
  getHostedSettingsPanel,
  HostedSettingsPanel,
} from '@/shared/ui/hosted-settings-panel.native';
import type { ProactiveSettingsProps } from './ProactiveSettings.bloom';

export function ProactiveSettingsSurface(props: ProactiveSettingsProps) {
  const { onChange, placeholder, ...model } = props;
  const Island = getHostedSettingsPanel('ProactiveSettings');
  if (!Island) {
    const fallback =
      require('./proactive-settings-fallback') as typeof import('./proactive-settings-fallback');
    return <fallback.ProactiveSettingsSurface {...props} />;
  }
  return (
    <HostedSettingsPanel
      Island={Island}
      name="ProactiveSettings"
      project={(slot) => ({
        ...model,
        placeholder: model.loading ? slot('placeholder', placeholder, 'fill') : null,
      })}
      intent={(name, value) => {
        if (
          name === 'onChange' &&
          !model.loading &&
          !model.unavailable &&
          typeof value === 'boolean'
        )
          onChange(value);
      }}
    />
  );
}
