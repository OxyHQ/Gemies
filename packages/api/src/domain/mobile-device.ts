export const DEVICE_CAPABILITIES = [
  'contacts',
  'calls',
  'location',
  'messages',
  'calendar',
] as const;
export type DeviceCapability = (typeof DEVICE_CAPABILITIES)[number];
