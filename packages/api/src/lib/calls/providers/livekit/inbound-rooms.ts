/**
 * Inbound calls arrive as rooms. A SIP dispatch rule (`sip_dispatch_rules`) puts each call in a
 * room of its own, `<prefix><random>`, with the one telephone participant in it. LiveKit's webhook
 * tells us when that participant joins (`routes/livekit-webhooks.ts`); the sweep asks LiveKit for
 * rooms it was not told about, so a lost webhook is a call answered a few seconds late, not a call
 * nobody answers.
 *
 * A room is a call only if its name starts with an ENABLED rule's prefix. Anything else in the
 * project (other products share it) is never touched.
 */

import { findCallByProviderId } from '../../../../db/calls/callRepository.js';
import { getDb } from '../../../../db/index.js';
import { log } from '../../../logger.js';
import { attestationFromSipAttributes } from '../../../../domain/phone-access.js';
import { e164Of } from '../../phone-numbers.js';
import { liveKitDeps } from './deps.js';
import { livekitCallProvider } from './provider.js';

/** LiveKit's participant kind for a SIP participant. */
export const SIP_PARTICIPANT_KIND = 3;
/** A room older than this with no call row was not announced to us and is left alone. */
const FRESH_ROOM_MS = 2 * 60_000;

export async function isInboundRoom(roomName: string): Promise<boolean> {
  const prefixes = await liveKitDeps().prefixes(getDb());
  return prefixes.some((prefix) => prefix !== '' && roomName.startsWith(prefix));
}

/** What a SIP participant's attributes say of the call: who called, and which of our numbers. */
export function inboundNumbers(attributes: Record<string, string>): {
  callerNumber: string | null;
  calledNumber: string | null;
} {
  return {
    callerNumber: e164Of(attributes['sip.phoneNumber']),
    calledNumber: e164Of(attributes['sip.trunkPhoneNumber']),
  };
}

/** Admit and answer a room's call. Safe to call again for the same room. */
export async function answerInboundRoom(
  roomName: string,
  attributes: Record<string, string>,
): Promise<void> {
  const { callerNumber, calledNumber } = inboundNumbers(attributes);
  if (!calledNumber) {
    log.voice.warn({ roomName }, 'An inbound SIP call did not say which number was called');
    const config = liveKitDeps().config();
    if (config)
      await liveKitDeps()
        .rooms(config)
        .deleteRoom(roomName)
        .catch(() => undefined);
    return;
  }
  await livekitCallProvider.handleInbound({
    callerNumber,
    calledNumber,
    providerCallId: roomName,
    // The carrier's STIR/SHAKEN header, mapped to attributes (docs/calls-api.md); not `A` unless it says so.
    attestation: attestationFromSipAttributes(attributes),
  });
}

/** Rooms of the dispatch rules that no call row names yet. */
export async function sweepInboundRooms(now: number = Date.now()): Promise<void> {
  const deps = liveKitDeps();
  const config = deps.config();
  if (!config) return;
  const prefixes = (await deps.prefixes(getDb())).filter((prefix) => prefix !== '');
  if (prefixes.length === 0) return;
  const rooms = deps.rooms(config);
  for (const room of await rooms.listRooms()) {
    if (!prefixes.some((prefix) => room.name.startsWith(prefix))) continue;
    // `creationTime` is in seconds.
    if (now - room.creationTime * 1000 > FRESH_ROOM_MS) continue;
    if (await findCallByProviderId(getDb(), 'livekit', room.name)) continue;
    const sip = (await rooms.listParticipants(room.name)).find(
      (participant) => participant.kind === SIP_PARTICIPANT_KIND,
    );
    if (!sip) continue;
    await answerInboundRoom(room.name, sip.attributes).catch((err: unknown) =>
      log.voice.warn({ err, room: room.name }, 'An inbound room could not be answered'),
    );
  }
}
