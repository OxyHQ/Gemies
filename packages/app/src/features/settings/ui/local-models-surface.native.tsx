import {
  getHostedSettingsPanel,
  HostedSettingsPanel,
} from '@/shared/ui/hosted-settings-panel.native';
import type { LocalModelsSettingsProps } from './LocalModelsSettings.bloom';

export function LocalModelsSurface(props: LocalModelsSettingsProps) {
  const Island = getHostedSettingsPanel('LocalModelsSettings');
  if (!Island) {
    const fallback = require('./local-models-fallback') as typeof import('./local-models-fallback');
    return <fallback.LocalModelsSurface {...props} />;
  }
  const { endpointField, nameField, onConsent, onTest, ...model } = props;
  return (
    <HostedSettingsPanel
      Island={Island}
      name="LocalModelsSettings"
      project={(slot) => ({
        ...model,
        endpointField: model.enabled ? slot('endpoint', endpointField, 'fit') : null,
        nameField: model.enabled ? slot('device-name', nameField, 'fit') : null,
        models: model.enabled
          ? model.models.map(({ id, valueField }) => ({
              id,
              valueField: slot(`model-${id}`, valueField, 'fit'),
            }))
          : [],
      })}
      intent={(name, value) => {
        if (name === 'onConsent' && typeof value === 'boolean') onConsent(value);
        if (name === 'onTest' && value === null && model.enabled && !model.testing) onTest();
      }}
    />
  );
}
