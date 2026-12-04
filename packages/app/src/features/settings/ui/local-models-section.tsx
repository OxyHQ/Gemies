import {
  LocalRuntimeProbeError,
  useLocalRuntimeProbe,
} from '@/features/local-models/runtime/use-local-runtime';
import { useTranslation } from '@/shared/i18n/use-translation';
import {
  DEFAULT_LOCAL_ENDPOINT,
  useLocalRuntimeStore,
} from '@/features/local-models/runtime/local-runtime-store';
import { LocalModelsSurface } from './local-models-surface';
import { SettingsValueField } from '@oxy.so/bloom/settings-modal/rows';
import { SettingsTextField } from '@oxy.so/bloom/settings-modal/fields';
import { useState } from 'react';
import { Platform } from 'react-native';

/** The origin Ollama has to be told to accept, quoted back as a runnable command. */
function browserOrigin(): string {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return '';
  return window.location.origin;
}

/** Safari is the one desktop browser that refuses a localhost request from an https page. */
function isSafari(): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  return /^((?!chrome|android|chromium).)*safari/i.test(navigator.userAgent);
}

export function LocalModelsSection() {
  const { t } = useTranslation();

  const consent = useLocalRuntimeStore((state) => state.consent);
  const endpoint = useLocalRuntimeStore((state) => state.endpoint);
  const label = useLocalRuntimeStore((state) => state.label);
  const setConsent = useLocalRuntimeStore((state) => state.setConsent);
  const setEndpoint = useLocalRuntimeStore((state) => state.setEndpoint);
  const setLabel = useLocalRuntimeStore((state) => state.setLabel);

  // Held locally while typing so a half-typed URL never becomes the live one —
  // the store's value is what the serving hook dials on the next turn.
  const [draftEndpoint, setDraftEndpoint] = useState(endpoint);

  const probe = useLocalRuntimeProbe();
  const models = probe.data ?? [];
  const origin = browserOrigin();

  /**
   * What went wrong, said in terms the person can act on.
   *
   * `Failed to fetch` is the browser's answer to two different problems and it
   * is the one string it gives for both, so the probe classifies them and this
   * only renders the classification. An unrecognised error keeps its own
   * message rather than being forced into one of the buckets.
   */
  const failure = probe.error instanceof LocalRuntimeProbeError ? probe.error : null;
  const unknownFailure = probe.error instanceof Error && failure === null ? probe.error : null;
  const failureText =
    failure === null
      ? null
      : failure.reason === 'unreachable'
        ? t('settings.localModels.unreachable', { endpoint })
        : failure.reason === 'refused'
          ? t('settings.localModels.refused', { endpoint })
          : failure.reason === 'http'
            ? t('settings.localModels.httpError', { status: failure.status })
            : t('settings.localModels.empty');

  const notices = [];
  const errorLabel = failureText ?? unknownFailure?.message;
  if (errorLabel) {
    notices.push({
      id: 'error',
      title: errorLabel,
      detail: failure?.reason === 'unreachable' ? t('settings.localModels.unreachableHint') : '',
    });
  }
  if (failure?.reason === 'refused' && origin) {
    notices.push({
      id: 'origin',
      title: t('settings.localModels.refusedHint'),
      detail: t('settings.localModels.command', { origin }),
    });
  }
  if (isSafari())
    notices.push({ id: 'safari', title: t('settings.localModels.safariHint'), detail: '' });
  const freeLabel = t('settings.localModels.free');
  const endpointLabel = t('settings.localModels.endpoint');
  const nameLabel = t('settings.localModels.deviceName');
  return (
    <LocalModelsSurface
      description={t('settings.localModels.description')}
      enabled={consent === 'granted'}
      consentLabel={t('settings.localModels.enable')}
      consentHint={t('settings.localModels.enableHint')}
      onConsent={(on) => setConsent(on ? 'granted' : 'declined')}
      endpointLabel={endpointLabel}
      endpointHint={t('settings.localModels.endpointHint')}
      endpointField={
        <SettingsTextField
          label={endpointLabel}
          value={draftEndpoint}
          onCommit={(value) => {
            setDraftEndpoint(value);
            setEndpoint(value.trim() || DEFAULT_LOCAL_ENDPOINT);
          }}
          placeholder={DEFAULT_LOCAL_ENDPOINT}
          showSavedToast={false}
        />
      }
      nameLabel={nameLabel}
      nameHint={t('settings.localModels.deviceNameHint')}
      nameField={
        <SettingsTextField
          label={nameLabel}
          value={label}
          onCommit={setLabel}
          showSavedToast={false}
        />
      }
      status={
        models.length
          ? t('settings.localModels.connected', { count: models.length })
          : t('settings.localModels.notConnected')
      }
      testLabel={t(probe.isFetching ? 'settings.localModels.testing' : 'settings.localModels.test')}
      testing={probe.isFetching}
      onTest={() => {
        setEndpoint(draftEndpoint.trim() || DEFAULT_LOCAL_ENDPOINT);
        void probe.refetch();
      }}
      notices={notices}
      modelsTitle={t('settings.localModels.modelsTitle')}
      modelsHint={t('settings.localModels.freeNote')}
      models={models.map((id) => ({
        id,
        valueField: <SettingsValueField muted>{freeLabel}</SettingsValueField>,
      }))}
    />
  );
}
