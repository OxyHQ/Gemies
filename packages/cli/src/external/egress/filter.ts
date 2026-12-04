/**
 * Where this computer will connect for a routed browser (Gemies ADR 0053): public web servers on
 * ports 80 and 443, and nothing on this computer or its network. Enforced HERE, whatever the server
 * asks.
 *
 * The answer, not the name, is checked: a name is resolved once, refused if ANY address it answers
 * is not public, and the connection goes to exactly an address that was checked, so a rebinding
 * resolver has no second lookup to answer differently. The conservative public-address rules are
 * those of GemiesOS's own egress proxy (`packages/gemies-os/src/browser/network.ts`), plus every
 * subnet this computer's interfaces are on.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

/** The only ports a routed browser reaches from here. */
export const ALLOWED_PORTS: readonly number[] = [80, 443];

/** Local names, which are never a public destination whatever they resolve to. */
const LOCAL_NAME = /(^|\.)(localhost|local|internal|home|lan|localdomain|arpa)$/;

/** Not a private range, but a cloud platform's own endpoint inside its machines (Azure). */
const PLATFORM_ADDRESSES = new Set(['168.63.129.16']);

/** Conservative global-unicast allow-list. Anything not provably public is refused. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    if (PLATFORM_ADDRESSES.has(address)) return false;
    const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  // Loopback, link-local, ULA and multicast fall outside 2000::/3. A zone id or an embedded dotted
  // quad (::ffff:10.0.0.1) is refused rather than unwrapped, and so is its hex spelling.
  if (family !== 6 || address.includes('.') || address.includes('%')) return false;
  const halves = address.toLowerCase().split('::');
  if (halves.length > 2) return false;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const words =
    halves.length === 1
      ? left
      : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  const first = Number.parseInt(words[0] ?? '0', 16);
  const second = Number.parseInt(words[1] ?? '0', 16);
  return (
    first >= 0x2000 &&
    first <= 0x3fff &&
    !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) &&
    first !== 0x2002 &&
    !(first === 0x3fff && second < 0x1000)
  );
}

export type Interfaces = ReturnType<typeof networkInterfaces>;

/** Every subnet this computer is on, and any further address it was told never to dial. */
export function localNetworks(interfaces: Interfaces, extra: readonly string[] = []): BlockList {
  const list = new BlockList();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const family = entry.family === 'IPv6' ? 'ipv6' : 'ipv4';
      const address = entry.address.split('%')[0] as string;
      const prefix = Number(entry.cidr?.split('/')[1]);
      // A /0 or nonsense prefix would refuse everything or nothing: the address alone then.
      if (Number.isInteger(prefix) && prefix > 0) list.addSubnet(address, prefix, family);
      else list.addAddress(address, family);
    }
  }
  for (const address of extra) {
    const family = isIP(address);
    if (family) list.addAddress(address, family === 6 ? 'ipv6' : 'ipv4');
  }
  return list;
}

export interface Address {
  readonly address: string;
  readonly family: number;
}

export type Resolve = (host: string) => Promise<readonly Address[]>;

export const systemResolve: Resolve = (host) => lookup(host, { all: true, verbatim: true });

export type DestinationResult =
  | { readonly ok: true; readonly address: string; readonly family: 4 | 6 }
  | { readonly ok: false; readonly reason: 'blocked' | 'unreachable' };

const BLOCKED: DestinationResult = { ok: false, reason: 'blocked' };

export interface DestinationOptions {
  readonly resolve?: Resolve;
  readonly interfaces?: () => Interfaces;
  /** Addresses never to dial besides the private and local ones: this connection's public one. */
  readonly deny?: readonly string[];
}

/** The address to connect to for `host:port`, or why there is none. */
export async function destinationAddress(
  host: string,
  port: number,
  options: DestinationOptions = {},
): Promise<DestinationResult> {
  if (!ALLOWED_PORTS.includes(port)) return BLOCKED;
  const name = host
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (!name || /[\s/\\@%?#]/.test(name) || LOCAL_NAME.test(name)) return BLOCKED;
  let answers: readonly Address[];
  const literal = isIP(name);
  if (literal) {
    answers = [{ address: name, family: literal }];
  } else {
    try {
      answers = await (options.resolve ?? systemResolve)(name);
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
  }
  if (answers.length === 0) return { ok: false, reason: 'unreachable' };
  const local = localNetworks((options.interfaces ?? networkInterfaces)(), options.deny);
  // One private answer among public ones is how a rebinding resolver hedges: refuse the name.
  const refused = answers.some(({ address }) => {
    if (!isPublicAddress(address)) return true;
    return local.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
  });
  if (refused) return BLOCKED;
  const chosen = answers.find((answer) => answer.family === 4) ?? answers[0];
  if (!chosen) return BLOCKED;
  return { ok: true, address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}
