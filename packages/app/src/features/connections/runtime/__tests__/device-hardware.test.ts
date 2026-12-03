import { beforeEach, expect, it, vi } from 'vitest';
import {
  calendarRange,
  contactQuery,
  phoneNumber,
  type DeviceAction,
} from '../../model/device-types';

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  request: vi.fn(),
  contacts: vi.fn(),
  dial: vi.fn(),
  message: vi.fn(),
  available: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  PermissionsAndroid: {
    check: mocks.check,
    request: mocks.request,
    PERMISSIONS: { READ_CONTACTS: 'read.contacts', READ_CALENDAR: 'read.calendar' },
    RESULTS: { GRANTED: 'granted' },
  },
}));
vi.mock('@/shared/platform/device-info', () => ({ collectDeviceInfo: vi.fn() }));
vi.mock('expo', () => ({
  requireOptionalNativeModule: () => ({
    available: mocks.available,
    openDialer: mocks.dial,
    openMessageComposer: mocks.message,
  }),
}));
vi.mock('expo-contacts', () => ({
  Contact: { getAllDetails: mocks.contacts },
  ContactField: { FULL_NAME: 'fullName', PHONES: 'phones' },
}));
import { executeOnDevice, systemAccess } from '../device-hardware';
const command = (capability: DeviceAction['capability'], input: DeviceAction['input']) => ({
  id: 'task',
  agentId: 'pepe',
  capability,
  input,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.available.mockResolvedValue(true);
  mocks.check.mockResolvedValue(true);
});
it('reads only a specific name and phone numbers, after a fresh read-only system check', async () => {
  mocks.contacts.mockResolvedValue([
    { fullName: 'Test', phones: [{ number: '+12025550123' }, {}] },
  ]);
  expect(await executeOnDevice(command('contacts', { query: ' Test ' }), () => {})).toEqual({
    contacts: [{ name: 'Test', phoneNumbers: ['+12025550123'] }],
  });
  expect(mocks.contacts).toHaveBeenCalledWith(['fullName', 'phones'], { name: 'Test', limit: 10 });
  expect(mocks.check).toHaveBeenCalledWith('read.contacts');
  expect(mocks.request).not.toHaveBeenCalled();
});
it('opens a user-controlled dialer and message composer with validated destinations', async () => {
  await executeOnDevice(command('calls', { number: '+1 (202) 555-0123' }), () => {});
  expect(mocks.dial).toHaveBeenCalledWith('+12025550123');
  await executeOnDevice(command('messages', { number: '+12025550123', text: 'Example' }), () => {});
  expect(mocks.message).toHaveBeenCalledWith('+12025550123', 'Example');
  expect(mocks.request).not.toHaveBeenCalled();
});
it('does not run after revocation, request permission during execution, or accept dial commands', async () => {
  mocks.check.mockResolvedValue(false);
  await expect(executeOnDevice(command('contacts', { query: 'Test' }), () => {})).rejects.toThrow(
    'permission_denied',
  );
  await expect(executeOnDevice(command('calls', { number: '*#06#' }), () => {})).rejects.toThrow(
    'invalid_input',
  );
  await expect(
    executeOnDevice(command('calls', { number: '2025550123' }), () => {
      throw Error('access_revoked');
    }),
  ).rejects.toThrow('access_revoked');
  expect(mocks.contacts).not.toHaveBeenCalled();
  expect(mocks.dial).not.toHaveBeenCalled();
  expect(mocks.request).not.toHaveBeenCalled();
  mocks.request.mockResolvedValue('granted');
  expect(await systemAccess('calendar', true)).toBe(true);
  expect(mocks.request).toHaveBeenCalledWith('read.calendar');
});
it('rejects wildcard lookups, dial URIs and unbounded calendar intervals', () => {
  for (const query of ['', '%', 'a_']) expect(() => contactQuery(query)).toThrow();
  for (const destination of ['tel:123', '123;456', '+123,45', '+'])
    expect(() => phoneNumber(destination)).toThrow();
  expect(() => calendarRange({ start: '2026-12-01', end: '2026-12-09' })).toThrow();
  expect(() => calendarRange({ start: 'bad', end: '2026-12-09' })).toThrow();
  expect(calendarRange({ start: '2026-12-01', end: '2026-12-08' }).start.toISOString()).toBe(
    '2026-12-01T00:00:00.000Z',
  );
});
