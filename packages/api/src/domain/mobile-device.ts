import { z } from 'zod';

export const DEVICE_CAPABILITIES = [
  'contacts',
  'calls',
  'location',
  'messages',
  'calendar',
] as const;
export type DeviceCapability = (typeof DEVICE_CAPABILITIES)[number];

const phone = z
  .string()
  .max(45)
  .refine(
    (value) => /^\+?[0-9]{3,15}$/.test(value.replace(/[ ().-]/g, '')),
    'Use a telephone number with 3 to 15 digits and an optional leading +.',
  );
export const deviceInputs = {
  contacts: z
    .object({
      query: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .regex(/^[^%_*?]+$/),
    })
    .strict(),
  calls: z.object({ number: phone }).strict(),
  location: z.object({}).strict(),
  messages: z.object({ number: phone, text: z.string().max(1500).optional() }).strict(),
  calendar: z
    .object({
      start: z.string().datetime({ offset: true }),
      end: z.string().datetime({ offset: true }),
    })
    .strict()
    .refine(({ start, end }) => {
      const interval = Date.parse(end) - Date.parse(start);
      return interval > 0 && interval <= 7 * 24 * 60 * 60 * 1000;
    }, 'Choose a date range of at most seven days.'),
};
