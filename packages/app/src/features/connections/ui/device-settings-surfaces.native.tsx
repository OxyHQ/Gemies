import {
  getHostedSettingsPanel,
  HostedSettingsPanel,
  type PutSlot,
} from '@/shared/ui/hosted-settings-panel.native';
import type { DevicesOverviewProps, PhoneRow } from './DevicesOverview.bloom';
import type { DeviceDetailsProps } from './DeviceDetails.bloom';

function overview(props: DevicesOverviewProps, slot: PutSlot) {
  const { localPhone, otherDevices, placeholder, feedback, onRetry, onConnect, onOpen, ...model } =
    props;
  const phone = ({ id, name, os, icon }: PhoneRow) => ({
    id,
    name,
    os,
    icon: slot(`phone:${id}`, icon, 22, 22),
  });
  return {
    ...model,
    localPhone: localPhone ? phone(localPhone) : null,
    otherDevices: otherDevices.map(phone),
    placeholder: slot('placeholder', placeholder, 'fill'),
    feedback: feedback ? slot('feedback', feedback, 'fill') : null,
  };
}

function details(props: DeviceDetailsProps, slot: PutSlot) {
  const { agents, back, note, feedback, onPermission, onAgent, onDisconnect, ...model } = props;
  return {
    ...model,
    back: slot('back', back, 'fit'),
    note: slot('note', note, 'fill'),
    feedback: feedback ? slot('feedback', feedback, 'fill') : null,
    agents: agents.map(({ id, label, avatar, enabled }) => ({
      id,
      label,
      enabled,
      avatar: slot(`agent:${id}`, avatar, 32, 32),
    })),
  };
}

export function DevicesOverviewSurface(props: DevicesOverviewProps) {
  const Island = getHostedSettingsPanel('DevicesOverview');
  if (!Island) {
    const fallback =
      require('./device-settings-fallback') as typeof import('./device-settings-fallback');
    return <fallback.DevicesOverviewSurface {...props} />;
  }
  return (
    <HostedSettingsPanel
      Island={Island}
      name="DevicesOverview"
      project={(slot) => overview(props, slot)}
      intent={(name, value) => {
        if (
          name === 'open' &&
          typeof value === 'string' &&
          [props.localPhone, ...props.otherDevices].some((row) => row?.id === value)
        )
          props.onOpen(value);
        if (name === 'connect' && !props.localPhone && !props.connectDisabled) props.onConnect();
        if (name === 'retry' && props.loadFailed) props.onRetry();
      }}
    />
  );
}

export function DeviceDetailsSurface(props: DeviceDetailsProps) {
  const Island = getHostedSettingsPanel('DeviceDetails');
  if (!Island) {
    const fallback =
      require('./device-settings-fallback') as typeof import('./device-settings-fallback');
    return <fallback.DeviceDetailsSurface {...props} />;
  }
  return (
    <HostedSettingsPanel
      Island={Island}
      name="DeviceDetails"
      project={(slot) => details(props, slot)}
      intent={(name, value) => {
        if (name === 'disconnect' && !props.busy) props.onDisconnect();
        if (
          !props.editable ||
          !Array.isArray(value) ||
          value.length !== 2 ||
          typeof value[0] !== 'string' ||
          typeof value[1] !== 'boolean'
        )
          return;
        const [id, enabled] = value;
        if (name === 'permission' && props.permissions.some((row) => row.id === id))
          props.onPermission(id, enabled);
        if (name === 'agent' && props.agents.some((row) => row.id === id))
          props.onAgent(id, enabled);
      }}
    />
  );
}
