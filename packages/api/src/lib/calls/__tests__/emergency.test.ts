import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../db/index.js', async (original) => ({
  ...(await original<typeof import('../../../db/index.js')>()),
  getDb: () => {
    throw new Error('no database in this test');
  },
}));

const { EMERGENCY_FLOOR, assertNotEmergency, dialledForms, isEmergencyNumber } = await import(
  '../emergency.js'
);

describe('emergency and short numbers are never dialled', () => {
  it.each([
    '112',
    '911',
    '999',
    '000',
    '110',
    '119',
    '118',
    '061',
    '062',
    '080',
    '085',
    '088',
    '091',
    '092',
    '060',
    '065',
    '066',
    '068',
    '081',
    '089',
    '933',
    '988',
  ])('refuses %s', async (number) => {
    expect(await isEmergencyNumber(number)).toBe(true);
    await expect(assertNotEmergency(number)).rejects.toMatchObject({
      code: 'emergency_number_not_supported',
      message: expect.stringContaining('does not support emergency calls'),
    });
  });

  it.each([
    '+34 112',
    '+34112',
    '0034 112',
    '+1 911',
    '1-911',
    '+1 (988)',
    '+52 911',
    '+52 066',
    '+52 089',
    '+34 061',
    '+34061',
    ' 0 91 ',
    '+1 933',
    '00 1 911',
    '(911)',
  ])(
    'refuses %s, with or without a country code, a plus, an exit code or punctuation',
    async (number) => {
      expect(await isEmergencyNumber(number)).toBe(true);
    },
  );

  it.each([
    '+34612345678',
    '+14155550123',
    '+525512345678',
    '+34911234567',
    '+1 415 555 0911',
    '+34 900 112 233',
  ])('leaves %s alone', async (number) => {
    expect(await isEmergencyNumber(number)).toBe(false);
    await expect(assertNotEmergency(number)).resolves.toBeUndefined();
  });

  it('holds without the table: the floor is in code', () => {
    for (const digits of ['112', '911', '999', '000']) expect(EMERGENCY_FLOOR).toContain(digits);
    expect(dialledForms('+34 112')).toContain('112');
  });
});
