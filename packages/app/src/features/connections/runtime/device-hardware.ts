import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { collectDeviceInfo } from '@/shared/platform/device-info';
import {
  calendarRange,
  contactQuery,
  phoneNumber,
  type DeviceAction,
  type DeviceCapability,
} from '../model/device-types';

interface DeviceIntents {
  available(capability: 'calls' | 'messages'): boolean | Promise<boolean>;
  openDialer(number: string): Promise<void>;
  openMessageComposer(number: string, text: string): Promise<void>;
}
const deviceIntents = () => requireOptionalNativeModule<DeviceIntents>('GemieDeviceActions');

export const nativeDevice = Platform.OS === 'ios' || Platform.OS === 'android';

export async function describeDevice() {
  const device = await collectDeviceInfo();
  const model = device.modelName || device.brand || device.platformOS;
  const os = [device.osName || device.platformOS, device.osVersion].filter(Boolean).join(' ');
  return { name: device.deviceName || model, model, os };
}

/** Only a person enabling a capability can request permission; execution only checks it. */
export async function systemAccess(
  capability: DeviceCapability,
  request = false,
): Promise<boolean> {
  if (!nativeDevice) return false;
  switch (capability) {
    case 'contacts':
    case 'calendar': {
      if (Platform.OS === 'android') {
        const permission =
          capability === 'contacts'
            ? PermissionsAndroid.PERMISSIONS.READ_CONTACTS
            : PermissionsAndroid.PERMISSIONS.READ_CALENDAR;
        return request
          ? (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED
          : PermissionsAndroid.check(permission);
      }
      if (capability === 'contacts') {
        const contacts = await import('expo-contacts');
        const status = await (request
          ? contacts.requestPermissionsAsync()
          : contacts.getPermissionsAsync());
        return status.granted || status.accessPrivileges === 'limited';
      }
      const calendar = await import('expo-calendar');
      return (
        await (request ? calendar.requestCalendarPermissions() : calendar.getCalendarPermissions())
      ).granted;
    }
    case 'location': {
      const location = await import('expo-location');
      return (
        await (request
          ? location.requestForegroundPermissionsAsync()
          : location.getForegroundPermissionsAsync())
      ).granted;
    }
    case 'messages':
    case 'calls':
      return (await deviceIntents()?.available(capability)) ?? false;
  }
}

export async function executeOnDevice(action: DeviceAction, authorize: () => void) {
  if (!(await systemAccess(action.capability))) throw Error('permission_denied');
  const { input } = action;
  switch (action.capability) {
    case 'contacts': {
      const query = contactQuery(input.query);
      const { Contact, ContactField } = await import('expo-contacts');
      authorize();
      const rows = await Contact.getAllDetails(
        [ContactField.FULL_NAME, ContactField.PHONES] as const,
        { name: query, limit: 10 },
      );
      return {
        contacts: rows.slice(0, 10).map((row) => ({
          name: row.fullName ?? '',
          phoneNumbers: (row.phones ?? [])
            .slice(0, 5)
            .flatMap((phone) => (phone.number ? [phone.number] : [])),
        })),
      };
    }
    case 'calendar': {
      const { start, end } = calendarRange(input);
      const calendar = await import('expo-calendar');
      authorize();
      const calendars = await calendar.getCalendars(calendar.EntityTypes.EVENT);
      authorize();
      const events = calendars.length ? await calendar.listEvents(calendars, start, end) : [];
      return {
        events: events
          .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
          .slice(0, 20)
          .map((event) => ({
            title: event.title,
            start: new Date(event.startDate).toISOString(),
            end: new Date(event.endDate).toISOString(),
          })),
      };
    }
    case 'location': {
      const location = await import('expo-location');
      authorize();
      const { coords } = await location.getCurrentPositionAsync({
        accuracy: location.Accuracy.Balanced,
      });
      return {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyMeters: coords.accuracy,
      };
    }
    case 'calls': {
      const number = phoneNumber(input.number);
      const intents = deviceIntents();
      if (!intents) throw Error('unavailable');
      authorize();
      await intents.openDialer(number);
      return { status: 'dialer_opened' };
    }
    case 'messages': {
      const number = phoneNumber(input.number);
      const body = input.text ?? '';
      if (typeof body !== 'string' || body.length > 2000) throw Error('invalid_input');
      const intents = deviceIntents();
      if (!intents) throw Error('unavailable');
      authorize();
      await intents.openMessageComposer(number, body);
      return { status: 'composer_opened' };
    }
  }
}
