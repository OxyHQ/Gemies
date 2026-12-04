import { describe, expect, it, vi } from 'vitest';
import { destinationAddress, type Interfaces, isPublicAddress } from '../filter.js';

const none = (): Interfaces => ({});
const answers =
  (...addresses: string[]) =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

const to = (host: string, port = 443, resolve = answers('93.184.216.34'), interfaces = none) =>
  destinationAddress(host, port, { resolve, interfaces });

const BLOCKED = { ok: false, reason: 'blocked' };

describe('which addresses are public', () => {
  it.each([
    '0.0.0.0',
    '0.1.2.3',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.254',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '239.255.255.250',
    '240.0.0.1',
    '255.255.255.255',
    '168.63.129.16',
  ])('refuses IPv4 %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    'fe80::1',
    'fc00::1',
    'fd00:ec2::254',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:c0a8:101',
    '::10.0.0.1',
    '64:ff9b::a00:1',
    '2001::1',
    '2001:db8::1',
    '2002:a00:1::1',
    '3fff::1',
    '100::1',
    'fe80::1%eth0',
  ])('refuses IPv6 %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    '1.1.1.1',
    '93.184.216.34',
    '100.63.255.255',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '2a00:1450:4003:80f::200e',
  ])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('where a routed browser may connect', () => {
  it('connects to the address it checked, on 80 and 443 only', async () => {
    expect(await to('example.com', 443)).toEqual({
      ok: true,
      address: '93.184.216.34',
      family: 4,
    });
    expect(await to('example.com', 80)).toMatchObject({ ok: true });
    for (const port of [0, 22, 25, 8080, 3128, 6379, 65535]) {
      expect(await to('example.com', port), String(port)).toEqual(BLOCKED);
    }
  });

  it('resolves a name once, and refuses it when any answer is private (rebinding)', async () => {
    const hedged = vi.fn(answers('93.184.216.34', '10.0.0.5'));
    expect(await to('rebind.example', 443, hedged)).toEqual(BLOCKED);
    expect(hedged).toHaveBeenCalledTimes(1);

    // A resolver that would answer differently the second time is never asked a second time.
    const flip = vi
      .fn()
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    expect(await to('flip.example', 443, flip)).toEqual({
      ok: true,
      address: '93.184.216.34',
      family: 4,
    });
    expect(flip).toHaveBeenCalledTimes(1);

    expect(await to('metadata.example', 80, answers('169.254.169.254'))).toEqual(BLOCKED);
    expect(await to('v6.example', 443, answers('2606:4700::1', '::1'))).toEqual(BLOCKED);
  });

  it.each([
    'localhost',
    'LOCALHOST.',
    'printer.local',
    'nas.lan',
    'router.home',
    'db.internal',
    '1.0.0.127.in-addr.arpa',
    '[::1]',
    '127.0.0.1',
    '192.168.0.1',
    'a b',
    'user@example.com',
  ])('refuses %s whatever it would resolve to', async (host) => {
    expect(await to(host)).toEqual(BLOCKED);
  });

  it('refuses this computer’s own subnets, public as their addresses may be', async () => {
    const interfaces = (): Interfaces => ({
      eth0: [
        {
          address: '93.184.216.9',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '93.184.216.9/24',
        },
        {
          address: '2a00:1450:4003:80f::9',
          netmask: 'ffff:ffff:ffff:ffff::',
          family: 'IPv6',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '2a00:1450:4003:80f::9/64',
          scopeid: 0,
        },
      ],
    });
    expect(await to('lan.example', 443, answers('93.184.216.34'), interfaces)).toEqual(BLOCKED);
    expect(await to('lan6.example', 443, answers('2a00:1450:4003:80f::200e'), interfaces)).toEqual(
      BLOCKED,
    );
    expect(await to('far.example', 443, answers('1.1.1.1'), interfaces)).toMatchObject({
      ok: true,
    });
  });

  it('refuses the public address it was told is its own router’s', async () => {
    expect(
      await destinationAddress('me.example', 443, {
        resolve: answers('93.184.216.34'),
        interfaces: none,
        deny: ['93.184.216.34'],
      }),
    ).toEqual(BLOCKED);
  });

  it('says unreachable for a name that does not resolve', async () => {
    const failing = async () => {
      throw new Error('ENOTFOUND');
    };
    expect(await to('nope.example', 443, failing)).toEqual({ ok: false, reason: 'unreachable' });
    expect(await to('empty.example', 443, answers())).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
