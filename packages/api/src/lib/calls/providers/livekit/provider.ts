/**
 * LiveKit SIP behind {@link CallProvider}, the default provider (docs/calls-api.md, "Providers").
 *
 * An outbound call is a LiveKit room: the gemie joins it (`link.ts`), LiveKit dials the callee into
 * it over an outbound SIP trunk (`CreateSIPParticipant`), and when they answer the gemie's voice
 * session opens on the room's audio, exactly as the in-app voice path does. An inbound call is a
 * SIP dispatch rule that puts each call in a room of its own; the gemie joins that one.
 *
 * Which trunk carries a call, and which carrier is behind it, is data (`sip_trunks`); with no
 * enabled trunk the provider is `not_configured`. Nothing here buys a number or adds a person to a
 * room: it is the gemie and one telephone participant, or nothing.
 */

import { SipCallError } from 'livekit-server-sdk';
import { findCallByProviderId } from '../../../../db/calls/callRepository.js';
import { getDb } from '../../../../db/index.js';
import { CallRefusal } from '../../../../domain/call.js';
import { log } from '../../../logger.js';
import { admitInbound } from '../../inbound.js';
import { classifyDestination } from '../../phone-numbers.js';
import { refusedProvisioning } from '../provisioning.js';
import type { CallProvider, InboundCallInput, InboundDecision } from '../types.js';
import { liveKitDeps } from './deps.js';
import { livekitMeter } from './meter.js';
import { failsOverOn, outcomeOfSipStatus, routeOutbound } from './routing.js';
import { speakOnLine, endLocalCall, settleLiveKitCall } from './session.js';

/** The room of an outbound call. */
export const outboundRoomName = (callId: string) => `gemie-call-${callId.replace(/^call_/, '')}`;
/** How long after the dial the line may take to say it is answered. */
const ANSWER_WAIT_MS = 15_000;

const notConfigured = () =>
  new CallRefusal('not_configured', 'Phone calls are not set up on Gemies yet.');

function sipStatusOf(error: unknown): number | undefined {
  return error instanceof SipCallError ? error.sipStatusCode : undefined;
}

/** Dial the callee into the room, over each trunk that serves them until one is up. */
async function dial(input: {
  readonly callId: string;
  readonly to: string;
  readonly from: string;
  readonly roomName: string;
  readonly ringSeconds: number;
  readonly maxSeconds: number;
}): Promise<'answered' | 'busy' | 'no_answer' | 'failed'> {
  const deps = liveKitDeps();
  const config = deps.config();
  const destination = classifyDestination(input.to);
  if (!config || !destination) return 'failed';
  const trunks = routeOutbound(await deps.trunks(getDb(), 'outbound'), destination);
  const sip = deps.sip(config);
  for (const trunk of trunks) {
    try {
      await sip.createSipParticipant(trunk.livekitTrunkId, input.to, input.roomName, {
        fromNumber: input.from,
        participantIdentity: `sip-${input.callId}`,
        participantName: 'Telephone',
        ringingTimeout: input.ringSeconds,
        maxCallDuration: input.maxSeconds,
        waitUntilAnswered: true,
        timeout: input.ringSeconds + 15,
      });
      return 'answered';
    } catch (error) {
      const status = sipStatusOf(error);
      log.voice.warn(
        { callId: input.callId, status, trunk: trunk.id },
        'A SIP dial did not connect',
      );
      if (!failsOverOn(status)) {
        const outcome = outcomeOfSipStatus(status);
        return outcome === 'busy' || outcome === 'no_answer' ? outcome : 'failed';
      }
    }
  }
  return 'failed';
}

async function placeOutbound(input: Parameters<CallProvider['placeOutbound']>[0]) {
  const deps = liveKitDeps();
  const config = deps.config();
  if (!config) throw notConfigured();
  const destination = classifyDestination(input.to);
  if (!destination) throw notConfigured();
  const trunks = routeOutbound(await deps.trunks(getDb(), 'outbound'), destination);
  if (trunks.length === 0)
    throw new CallRefusal('not_configured', 'No SIP trunk carries calls to that country yet.');

  const roomName = outboundRoomName(input.callId);
  const rooms = deps.rooms(config);
  // The gemie and the one telephone participant: nobody else can join.
  await rooms.createRoom({ name: roomName, emptyTimeout: 60, maxParticipants: 2 });
  const link = await deps.connect({
    config,
    roomName,
    identity: `gemie-${input.callId}`,
    removeParticipant: (identity) =>
      rooms.removeParticipant(roomName, identity).then(() => undefined),
  });

  // Dialling takes as long as it rings: the approval does not wait for it.
  void (async () => {
    const reportEnded = async (outcome: 'busy' | 'no_answer' | 'failed') => {
      await link.close();
      await rooms.deleteRoom(roomName).catch(() => undefined);
      const call = await deps.findCall(getDb(), input.callId);
      if (!call) return;
      const { applyProviderReport } = await import('../../phone-channel.js');
      await applyProviderReport(call, {
        state: 'ended',
        outcome,
        usage: { billableSeconds: 0, providerCostUsd: 0 },
      });
    };
    try {
      const result = await dial({ ...input, roomName });
      if (result !== 'answered') return await reportEnded(result);
      await link.waitForAnswer(ANSWER_WAIT_MS);
      const call = await deps.findCall(getDb(), input.callId);
      if (!call || call.status !== 'ringing') {
        // Hung up while it rang: the line goes down with the room.
        await link.close();
        await rooms.deleteRoom(roomName).catch(() => undefined);
        return;
      }
      await speakOnLine(call, link, {
        onEnded: () => rooms.deleteRoom(roomName).catch(() => undefined),
      });
    } catch (error) {
      log.voice.error({ err: error, callId: input.callId }, 'A LiveKit call could not be carried');
      await reportEnded('failed').catch(() => undefined);
    }
  })();
  return { providerCallId: roomName };
}

/** An inbound call's room: admit it, or take the room down. */
async function handleInbound(input: InboundCallInput): Promise<InboundDecision> {
  const deps = liveKitDeps();
  const config = deps.config();
  if (!config) return { accept: false, reason: 'not_enabled' };
  const rooms = deps.rooms(config);
  const roomName = input.providerCallId;
  const admitted = await admitInbound({
    provider: 'livekit',
    providerCallId: roomName,
    calledNumber: input.calledNumber,
    callerNumber: input.callerNumber,
  });
  if (!admitted.admitted) {
    if (admitted.refusal !== 'duplicate') await rooms.deleteRoom(roomName).catch(() => undefined);
    return admitted.refusal === 'duplicate'
      ? { accept: true, callId: admitted.call.id }
      : {
          accept: false,
          reason:
            admitted.refusal === 'busy' || admitted.refusal === 'rate_limited'
              ? 'busy'
              : admitted.refusal,
        };
  }
  const { call, ownerRecognised } = admitted;
  try {
    const link = await deps.connect({
      config,
      roomName,
      identity: `gemie-${call.id}`,
      removeParticipant: (identity) =>
        rooms.removeParticipant(roomName, identity).then(() => undefined),
    });
    await link.waitForAnswer(ANSWER_WAIT_MS);
    await speakOnLine(call, link, {
      ownerRecognised,
      onEnded: () => rooms.deleteRoom(roomName).catch(() => undefined),
    });
  } catch (error) {
    log.voice.error(
      { err: error, callId: call.id },
      'An inbound LiveKit call could not be carried',
    );
    await rooms.deleteRoom(roomName).catch(() => undefined);
    const { endPhoneCall } = await import('../../phone-channel.js');
    await endPhoneCall(call.id, 'failed', 'error', 'system');
    await settleLiveKitCall(call.id);
  }
  return { accept: true, callId: call.id };
}

export const livekitCallProvider: CallProvider = {
  id: 'livekit',
  async availability() {
    const deps = liveKitDeps();
    if (!deps.config()) return 'not_configured';
    return (await deps.trunks(getDb(), 'outbound')).length > 0 ? 'available' : 'not_configured';
  },
  async estimateCostPerMinute(to) {
    const deps = liveKitDeps();
    const destination = classifyDestination(to);
    if (!destination) return null;
    const [trunk] = routeOutbound(await deps.trunks(getDb(), 'outbound'), destination);
    return trunk?.carrierUsdPerMinute ?? null;
  },
  placeOutbound,
  async hangup(providerCallId) {
    const deps = liveKitDeps();
    const config = deps.config();
    if (!config) throw notConfigured();
    // Deleting the room takes the telephone participant down with it, whichever task holds the call.
    await deps
      .rooms(config)
      .deleteRoom(providerCallId)
      .catch(() => undefined);
    const call = await findCallByProviderId(getDb(), 'livekit', providerCallId);
    if (call) await endLocalCall(call.id);
  },
  async fetchReport(providerCallId, call) {
    const deps = liveKitDeps();
    const config = deps.config();
    if (!config) return null;
    const rooms = await deps.rooms(config).listRooms([providerCallId]);
    if (rooms.length > 0) return { state: 'in_progress' };
    const end = call.endedAt ?? new Date();
    const seconds = call.answeredAt
      ? Math.max(0, Math.round((end.getTime() - call.answeredAt.getTime()) / 1000))
      : 0;
    return {
      state: 'ended',
      outcome: call.answeredAt ? 'completed' : 'no_answer',
      usage: livekitMeter({
        durationSeconds: seconds,
        providerUsdPerMinute: call.providerUsdPerMinute,
      }),
    };
  },
  meter: livekitMeter,
  handleInbound,
  provisioning: refusedProvisioning,
};
