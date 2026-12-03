import {
  getHostedSettingsPanel,
  HostedSettingsPanel,
} from '@/shared/ui/hosted-settings-panel.native';
import type { PersonalizationSettingsProps } from './PersonalizationSettings.bloom';

export function PersonalizationSettingsSurface({ rows, onChange }: PersonalizationSettingsProps) {
  const Island = getHostedSettingsPanel('PersonalizationSettings');
  if (!Island) {
    const fallback =
      require('./personalization-settings-fallback') as typeof import('./personalization-settings-fallback');
    return <fallback.PersonalizationSettingsSurface rows={rows} onChange={onChange} />;
  }
  return (
    <HostedSettingsPanel
      Island={Island}
      name="PersonalizationSettings"
      project={() => ({ rows })}
      intent={(name, payload) => {
        if (name !== 'onChange' || typeof payload !== 'object' || payload === null) return;
        if (!('id' in payload) || !('value' in payload) || typeof payload.value !== 'string')
          return;
        const row = rows.find((item) => item.id === payload.id);
        if (row?.choices.some((item) => item.value === payload.value))
          onChange(row.id, payload.value);
      }}
    />
  );
}
