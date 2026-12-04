import type {
  EgressComputer,
  useExternalAgents,
} from '@/features/connections/runtime/use-external-agents';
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

const K = 'settings.connections.egress';

type ExternalAgents = ReturnType<typeof useExternalAgents>;

/** Which sentence says where routing stands on a computer. */
export function egressStatusKey(computer: EgressComputer): string {
  const prefix = computer.egress.active ? 'on' : 'off';
  if (!computer.online) return `${K}.${prefix}Offline`;
  return `${K}.${prefix}${computer.allowedOnComputer ? 'Ready' : 'NotAllowed'}`;
}

/**
 * "Route traffic through this computer" for Settings › Connect external Gemie (ADR 0053): a switch
 * per computer, off for everyone, switched on only after the person reads and accepts what it does;
 * and a code to connect a computer just for this. `null` when the server does not offer it.
 */
export function useEgressSection(
  external: Pick<
    ExternalAgents,
    | 'computers'
    | 'networkInvite'
    | 'networkInviteExpired'
    | 'createNetworkInvite'
    | 'setEgress'
    | 'remove'
  >,
): SettingsPageSection | null {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  /** The computers whose switch is being written: not flipped again meanwhile. */
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const { computers, networkInvite: invite, networkInviteExpired: inviteExpired } = external;

  if (computers === null) return null;

  const copyCommand = async (command: string) => {
    await Clipboard.setStringAsync(command);
    toast.success(t(`${K}.copied`));
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      await copyCommand((await external.createNetworkInvite()).prompt);
    } catch (err) {
      console.error('Failed to create the network pairing code:', err);
      toast.error(t(`${K}.createFailed`));
    } finally {
      setCreating(false);
    }
  };

  const handleSwitch = async (computer: EgressComputer, active: boolean) => {
    // Switching on is a consent: the person reads what it does and says yes. Off is immediate.
    if (active) {
      const accepted = await confirm({
        title: t(`${K}.consentTitle`, { host: computer.hostName }),
        description: t(`${K}.consent`),
        confirmLabel: t(`${K}.consentConfirm`),
      });
      if (!accepted) return;
    }
    const { computerId } = computer;
    setSaving((current) => new Set(current).add(computerId));
    try {
      await external.setEgress(computerId, active);
    } catch (err) {
      console.error('Failed to change browser routing:', err);
      toast.error(t(`${K}.failed`));
    } finally {
      setSaving((current) => {
        const next = new Set(current);
        next.delete(computerId);
        return next;
      });
    }
  };

  const handleDisconnect = async (computer: EgressComputer) => {
    const ok = await confirm({
      title: t(`${K}.disconnectTitle`),
      description: t(`${K}.disconnectConfirm`),
      confirmLabel: t(`${K}.disconnect`),
      destructive: true,
    });
    if (!ok) return;
    try {
      for (const agentId of computer.agentIds) await external.remove(agentId);
      toast.success(t(`${K}.disconnected`));
    } catch (err) {
      console.error('Failed to disconnect the computer:', err);
      toast.error(t(`${K}.disconnectFailed`));
    }
  };

  const expiresAt = invite
    ? new Date(invite.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  return {
    key: 'egress',
    label: t(`${K}.title`),
    description: t(`${K}.description`),
    rows: [
      ...(computers.length
        ? computers.map((computer) => ({
            key: `egress-${computer.computerId}`,
            label: computer.hostName,
            description: t(egressStatusKey(computer)),
            control: (
              <View style={styles.row}>
                {computer.networkOnly ? (
                  <Button
                    size="sm"
                    appearance="outline"
                    tone="neutral"
                    onPress={() => handleDisconnect(computer)}
                  >
                    {t(`${K}.disconnect`)}
                  </Button>
                ) : null}
                <Switch
                  accessibilityLabel={t(`${K}.switchLabel`, { host: computer.hostName })}
                  checked={computer.egress.active}
                  disabled={saving.has(computer.computerId)}
                  onCheckedChange={(active: boolean) => handleSwitch(computer, active)}
                />
              </View>
            ),
          }))
        : [{ key: 'egress-empty', label: t(`${K}.empty`) }]),
      {
        key: 'egress-create',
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
              key: 'egress-code',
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
                    key: 'egress-command',
                    label: t(`${K}.commandLabel`),
                    description: invite.prompt,
                  },
                ]),
          ]
        : []),
    ],
  };
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
