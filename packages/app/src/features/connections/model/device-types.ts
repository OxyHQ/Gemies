export const deviceCapabilities = [
  'contacts',
  'calls',
  'location',
  'calendar',
  'messages',
] as const;
export type DeviceCapability = (typeof deviceCapabilities)[number];

export interface DeviceGrants {
  capabilities: DeviceCapability[];
  agentIds: string[];
}
export interface ConnectedDevice extends DeviceGrants {
  id: string;
  name: string;
  model: string;
  os: string;
  lastSeenAt: string;
  createdAt: string;
}
export interface LocalDevice extends DeviceGrants {
  id: string;
  credential: string;
  linked: boolean;
}
export interface DeviceAction {
  id: string;
  agentId: string;
  capability: DeviceCapability;
  input: Record<string, unknown>;
}
export function mayExecute(device: LocalDevice | null, action: DeviceAction): boolean {
  return Boolean(
    device?.linked &&
      device.agentIds.includes(action.agentId) &&
      device.capabilities.includes(action.capability),
  );
}
export function phoneNumber(input: unknown): string {
  if (typeof input !== 'string' || input.length > 45) throw Error('invalid_input');
  const number = input.replace(/[ ().-]/g, '');
  // Accept only a destination. Dial strings containing MMI, extensions, pauses or URI parameters
  // perform extra actions on some dialers.
  if (!/^\+?[0-9]{3,15}$/.test(number)) throw Error('invalid_input');
  return number;
}
export function contactQuery(input: unknown): string {
  if (typeof input !== 'string') throw Error('invalid_input');
  const query = input.trim();
  if (query.length < 2 || query.length > 100 || /[%_*?]/.test(query)) throw Error('invalid_input');
  return query;
}
export function calendarRange(input: DeviceAction['input']) {
  const start = new Date(typeof input.start === 'string' ? input.start : '');
  const end = new Date(typeof input.end === 'string' ? input.end : '');
  const duration = end.getTime() - start.getTime();
  if (!(duration > 0 && duration <= 7 * 86_400_000)) throw Error('invalid_input');
  return { start, end };
}
