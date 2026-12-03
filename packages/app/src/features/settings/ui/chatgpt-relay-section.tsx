import type { useExternalAgents } from '@/features/connections/runtime/use-external-agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import { Button } from '@oxy.so/bloom/button';
import { RiAddLine } from '@oxy.so/bloom/icons/RiAddLine';
import { RiFileCopyLine } from '@oxy.so/bloom/icons/RiFileCopyLine';
import { RiRefreshLine } from '@oxy.so/bloom/icons/RiRefreshLine';
import type { SettingsPageSection } from '@oxy.so/bloom/settings-modal';
import { confirm } from '@oxy.so/bloom/surfaces';
import { Switch } from '@oxy.so/bloom/switch';
import { toast } from '@oxy.so/bloom/toast';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

const K = 'settings.connections.chatgpt';

type ExternalAgents = ReturnType<typeof useExternalAgents>;

/**
 * "ChatGPT (your computer)" for Settings › Connect external Gemie (ADR 0047): the person's own
 * ChatGPT plan answers their own chats while the daemon runs on their computer. One section — the
 * code and the command to run, then a card per connected computer with its status, the consent
 * switch and Disconnect. `null` while the relay is off: with the flag off the option, its cards and
 * every word of it are absent, and a stray `chatgpt` link is not drawn either.
 *
 * A `chatgpt` link is not a gemie, so it lives here and nowhere in the gemie lists.
 */
export function useChatgptRelaySection(
  external: Pick<
    ExternalAgents,
    | 'chatgptLinks'
    | 'chatgptRelayEnabled'
    | 'chatgptInvite'
    | 'chatgptInviteExpired'
    | 'createChatgptInvite'
    | 'setChatgptConsent'
    | 'remove'
  >,
): SettingsPageSection | null {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  /** The links whose consent write is in flight: a switch is not flipped again meanwhile. */
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const {
    chatgptLinks,
    chatgptRelayEnabled,
    chatgptInvite: invite,
    chatgptInviteExpired: inviteExpired,
  } = external;

  if (!chatgptRelayEnabled) return null;

  const copyCommand = async (command: string) => {
    await Clipboard.setStringAsync(command);
    toast.success(t(`${K}.copied`));
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      await copyCommand((await external.createChatgptInvite()).prompt);
    } catch (err) {
      console.error('Failed to create the ChatGPT pairing code:', err);
      toast.error(t(`${K}.createFailed`));
    } finally {
      setCreating(false);
    }
  };

  const handleConsent = async (agentId: string, active: boolean) => {
    setSaving((current) => new Set(current).add(agentId));
    try {
      await external.setChatgptConsent(agentId, active);
    } catch (err) {
      console.error('Failed to change the ChatGPT consent:', err);
      toast.error(t(`${K}.consentFailed`));
    } finally {
      setSaving((current) => {
        const next = new Set(current);
        next.delete(agentId);
        return next;
      });
    }
  };

  const handleDisconnect = async (agentId: string) => {
    const ok = await confirm({
      title: t(`${K}.disconnectTitle`),
      description: t(`${K}.disconnectConfirm`),
      confirmLabel: t(`${K}.disconnect`),
      destructive: true,
    });
    if (!ok) return;
    try {
      await external.remove(agentId);
      toast.success(t(`${K}.disconnected`));
    } catch (err) {
      console.error('Failed to disconnect ChatGPT:', err);
      toast.error(t(`${K}.disconnectFailed`));
    }
  };

  const expiresAt = invite
    ? new Date(invite.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  return {
    key: 'chatgpt',
    label: t(`${K}.title`),
    description: t(`${K}.description`),
    rows: [
      {
        key: 'chatgpt-create',
        label: t(`${K}.createLabel`),
        description: t(`${K}.createHint`),
        control: (
          <Button
            size="sm"
            appearance="outline"
            tone="neutral"
            leadingIcon={RiAddLine}
            disabled={creating}
            onPress={handleCreate}
          >
            {t(`${K}.create`)}
          </Button>
        ),
      },
      ...(invite
        ? [
            {
              key: 'chatgpt-code',
              label: invite.code,
              description: inviteExpired
                ? t('settings.connections.externalAgents.expired')
                : t('settings.connections.externalAgents.codeHint', { time: expiresAt }),
              control: (
                <View style={styles.row}>
                  {inviteExpired ? null : (
                    <Button
                      size="sm"
                      appearance="outline"
                      tone="neutral"
                      leadingIcon={RiFileCopyLine}
                      onPress={() => copyCommand(invite.prompt)}
                    >
                      {t(`${K}.copy`)}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    appearance="outline"
                    tone="neutral"
                    leadingIcon={RiRefreshLine}
                    disabled={creating}
                    onPress={handleCreate}
                  >
                    {t('settings.connections.externalAgents.regenerate')}
                  </Button>
                </View>
              ),
            },
            ...(inviteExpired
              ? []
              : [
                  {
                    key: 'chatgpt-command',
                    label: t(`${K}.commandLabel`),
                    description: invite.prompt,
                  },
                ]),
          ]
        : []),
      ...chatgptLinks.flatMap((link) => {
        const consented = link.consent?.active === true;
        return [
          {
            key: `${link.agentId}-status`,
            label: link.hostName,
            description: link.online ? t(`${K}.connected`) : t(`${K}.offline`),
            control: (
              <Button
                size="sm"
                appearance="outline"
                tone="neutral"
                onPress={() => handleDisconnect(link.agentId)}
              >
                {t(`${K}.disconnect`)}
              </Button>
            ),
          },
          {
            key: `${link.agentId}-consent`,
            label: t(`${K}.consentLabel`),
            description: consented ? t(`${K}.consentOn`) : t(`${K}.consentOff`),
            control: (
              <Switch
                accessibilityLabel={t(`${K}.consentLabel`)}
                checked={consented}
                disabled={saving.has(link.agentId)}
                onCheckedChange={(active: boolean) => handleConsent(link.agentId, active)}
              />
            ),
          },
        ];
      }),
    ],
  };
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
});
