import { randomUUID } from 'node:crypto';
import { asSchema } from 'ai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePostgres, connectPostgres, type ApiDatabase } from '../index';
import {
  registerMobileDevice,
  setMobileGrants,
  devicesForAgent,
  enqueueMobileAction,
  nextMobileAction,
  answerMobileAction,
  getMobileActionResult,
  listMobileDevices,
  unlinkMobileDevice,
} from '../devices/mobileDevices';
import { buildMobileDeviceTools } from '../../lib/tools/mobile-device';

let db: ApiDatabase;
beforeAll(() => {
  db = connectPostgres(process.env.DATABASE_URL)!;
});
afterAll(() => closePostgres());

async function pair() {
  const id = randomUUID(),
    owner = randomUUID(),
    agent = randomUUID(),
    key = 'mock-test-hash';
  const registration = { id, name: 'Test Pixel', os: 'Android', model: 'Pixel', capabilities: [] };
  const device = await registerMobileDevice(db, owner, key, registration);
  expect(device?.agentIds).toEqual([]);
  return { id, owner, agent, key, registration };
}
describe('paired phones', () => {
  it('binds an installation to its account and key and keeps grants opt-in across retries', async () => {
    const { id, owner, agent, key, registration } = await pair();
    expect(await devicesForAgent(db, owner, agent)).toEqual([]);
    expect(await registerMobileDevice(db, 'another account', key, registration)).toBeUndefined();
    expect(
      await setMobileGrants(db, owner, id, 'wrong key', {
        agentIds: [agent],
        capabilities: ['calls'],
      }),
    ).toBeUndefined();
    expect(await nextMobileAction(db, 'another account', id, key)).toBeUndefined();
    const device = await setMobileGrants(db, owner, id, key, {
      agentIds: [agent],
      capabilities: ['calls'],
    });
    expect(device?.capabilities).toEqual(['calls']);
    expect(await registerMobileDevice(db, owner, key, registration)).toMatchObject({
      capabilities: ['calls'],
    });
    expect((await listMobileDevices(db, owner))[0]).not.toHaveProperty('keyHash');
    expect(Object.keys(await buildMobileDeviceTools(db, owner, agent))).toEqual(['phone_calls']);
    expect(await buildMobileDeviceTools(db, owner, 'unselected')).toEqual({});
    expect(await buildMobileDeviceTools(db, 'other', agent)).toEqual({});
    expect(await unlinkMobileDevice(db, 'other', id)).toBe(false);
  });
  it('validates a specific contact and a dialable destination before the phone can receive a request', async () => {
    const { id, owner, agent, key } = await pair();
    await setMobileGrants(db, owner, id, key, {
      agentIds: [agent],
      capabilities: ['contacts', 'calls', 'messages'],
    });
    const tools = await buildMobileDeviceTools(db, owner, agent);
    const validate = async (tool: string, input: unknown) => {
      const schema = asSchema(tools[tool].inputSchema);
      if (!schema.validate) throw Error('Expected runtime validation');
      return (await schema.validate({ deviceId: id, input })).success;
    };
    expect(await validate('phone_contacts', { query: ' Li ' })).toBe(true);
    for (const query of ['X', '  ', 'Ma%', '_Li', 'A*', 'Jo?']) {
      expect(await validate('phone_contacts', { query })).toBe(false);
    }
    for (const tool of ['phone_calls', 'phone_messages']) {
      for (const number of ['112', '+1 (202) 555-0123', '+123456789012345']) {
        expect(await validate(tool, { number })).toBe(true);
      }
      for (const number of ['12', '+1234567890123456', '*#06#', 'tel:123', '123;456', '123,456']) {
        expect(await validate(tool, { number })).toBe(false);
      }
    }
  });
  it('delivers a granted operation once and rejects expired, repeated and revoked operations', async () => {
    const { id, owner, agent, key } = await pair();
    await setMobileGrants(db, owner, id, key, { agentIds: [agent], capabilities: ['contacts'] });
    const until = new Date(Date.now() + 30_000);
    expect(
      await enqueueMobileAction(db, owner, agent, id, 'calls', { number: '5550100' }, until),
    ).toBeUndefined();
    const action = await enqueueMobileAction(
      db,
      owner,
      agent,
      id,
      'contacts',
      { query: 'Example' },
      until,
    );
    expect(action).toBeTruthy();
    expect(await answerMobileAction(db, owner, id, key, action!, true, {})).toBe(false);
    const claims = await Promise.all(
      Array.from({ length: 3 }, () => nextMobileAction(db, owner, id, key)),
    );
    expect(claims.filter(Boolean)).toEqual([
      { id: action, agentId: agent, capability: 'contacts', input: { query: 'Example' } },
    ]);
    expect(await answerMobileAction(db, owner, id, 'wrong', action!, true, {})).toBeUndefined();
    expect(await answerMobileAction(db, owner, id, key, action!, true, { contacts: [] })).toBe(
      true,
    );
    expect(await answerMobileAction(db, owner, id, key, action!, true, {})).toBe(false);
    expect(await getMobileActionResult(db, action!)).toEqual({
      ok: true,
      result: { contacts: [] },
    });
    await enqueueMobileAction(
      db,
      owner,
      agent,
      id,
      'contacts',
      { query: 'Past' },
      new Date(Date.now() - 1000),
    );
    expect(await nextMobileAction(db, owner, id, key)).toBeNull();
    const revoked = await enqueueMobileAction(
      db,
      owner,
      agent,
      id,
      'contacts',
      { query: 'Example' },
      until,
    );
    await setMobileGrants(db, owner, id, key, { agentIds: [], capabilities: [] });
    expect(await getMobileActionResult(db, revoked!)).toBeUndefined();
    expect(await nextMobileAction(db, owner, id, key)).toBeNull();
    expect(await unlinkMobileDevice(db, owner, id)).toBe(true);
    expect(await nextMobileAction(db, owner, id, key)).toBeUndefined();
  });
});
