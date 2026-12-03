import { toElement } from '@oxy.so/bloom-language/core';
import { ProactiveSettings } from '@/features/settings/ui/settings-bloom-views';
import { useEmailAlerts } from '@/features/notifications/runtime/use-email-alerts';
import { SettingsRowsSkeleton } from '@/shared/ui/skeletons';
import { useTranslation } from '@/shared/i18n/use-translation';

/** This page's own strings. */
const K = 'settings.assistant.proactive';

/**
 * When Alia and the agents may write first.
 *
 * Today one thing: an important email, Alia about the person's own Inbox. Each agent's own mailbox
 * is a switch in that agent's editor. On by default; the limits (three a day, none while
 * the last two are unanswered) are the same for everybody and not a setting.
 */
export function ProactiveSection() {
  const { alerts, loading, failed, setEnabled } = useEmailAlerts();

  return (
    <ProactivePreferences
      loading={loading}
      unavailable={failed || !alerts}
      enabled={alerts?.alia.enabled ?? false}
      onChange={(enabled) => setEnabled(null, enabled)}
    />
  );
}

export function ProactivePreferences(props: {
  loading: boolean;
  unavailable: boolean;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  return toElement(
    ProactiveSettings({
      ...props,
      placeholder: <SettingsRowsSkeleton control="switch" />,
      errorLabel: t(`${K}.loadFailed`),
      sectionTitle: t(`${K}.emailTitle`),
      alertLabel: t(`${K}.aliaEmailLabel`),
      alertDescription: t(`${K}.aliaEmailDescription`),
      limitsLabel: t(`${K}.limitsLabel`),
      limitsDescription: t(`${K}.limitsDescription`),
    }),
  );
}
