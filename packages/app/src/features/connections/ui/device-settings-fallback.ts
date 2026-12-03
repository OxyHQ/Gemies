import { toElement } from '@oxy.so/bloom-language/core';
import { DeviceDetails, type DeviceDetailsProps } from './DeviceDetails.bloom';
import { DevicesOverview, type DevicesOverviewProps } from './DevicesOverview.bloom';

export function DeviceDetailsSurface(props: DeviceDetailsProps) {
  return toElement(DeviceDetails(props));
}
export function DevicesOverviewSurface(props: DevicesOverviewProps) {
  return toElement(DevicesOverview(props));
}
