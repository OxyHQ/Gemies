/**
 * What the LiveKit provider talks to, as small interfaces, so its suites run against fakes and the
 * real SDK clients are built only when a call is actually placed.
 */

import { RoomServiceClient, SipClient } from 'livekit-server-sdk';
import { listDispatchPrefixes, listEnabledTrunks } from '../../../../db/calls/sipRepository.js';
import { findCallById } from '../../../../db/calls/callRepository.js';
import { getDb } from '../../../../db/index.js';
import { phoneVoiceCall } from '../../phone-session.js';
import { livekitConfig, type LiveKitConfig } from './config.js';
import { connectRoomLink, type RoomLinkFactory } from './link.js';

export interface RoomsApi {
  createRoom(options: {
    name: string;
    emptyTimeout: number;
    maxParticipants: number;
  }): Promise<unknown>;
  deleteRoom(name: string): Promise<void>;
  removeParticipant(room: string, identity: string): Promise<unknown>;
  listRooms(names?: string[]): Promise<Array<{ name: string; creationTime: number }>>;
  listParticipants(
    room: string,
  ): Promise<Array<{ identity: string; kind: number; attributes: Record<string, string> }>>;
}

export interface SipApi {
  createSipParticipant(
    trunkId: string,
    number: string,
    roomName: string,
    options: {
      fromNumber?: string;
      participantIdentity: string;
      participantName?: string;
      ringingTimeout?: number;
      maxCallDuration?: number;
      waitUntilAnswered?: boolean;
      timeout?: number;
    },
  ): Promise<unknown>;
}

export interface LiveKitDeps {
  config(): LiveKitConfig | null;
  rooms(config: LiveKitConfig): RoomsApi;
  sip(config: LiveKitConfig): SipApi;
  connect: RoomLinkFactory;
  trunks: typeof listEnabledTrunks;
  prefixes: typeof listDispatchPrefixes;
  findCall: typeof findCallById;
  voiceCall: typeof phoneVoiceCall;
}

export const defaultDeps: LiveKitDeps = {
  config: livekitConfig,
  rooms: (config) => {
    const client = new RoomServiceClient(config.httpUrl, config.apiKey, config.apiSecret);
    return {
      createRoom: (options) => client.createRoom(options),
      deleteRoom: (name) => client.deleteRoom(name),
      removeParticipant: (room, identity) => client.removeParticipant(room, identity),
      listRooms: async (names) =>
        (await client.listRooms(names)).map((room) => ({
          name: room.name,
          creationTime: Number(room.creationTime),
        })),
      listParticipants: async (room) =>
        (await client.listParticipants(room)).map((participant) => ({
          identity: participant.identity,
          kind: Number(participant.kind),
          attributes: { ...participant.attributes },
        })),
    };
  },
  sip: (config) => new SipClient(config.httpUrl, config.apiKey, config.apiSecret),
  connect: connectRoomLink,
  trunks: listEnabledTrunks,
  prefixes: listDispatchPrefixes,
  findCall: findCallById,
  // Wrapped: this module is part of an import cycle with the phone channel.
  voiceCall: (call, options) => phoneVoiceCall(call, options),
};

let override: Partial<LiveKitDeps> | undefined;

export function liveKitDeps(): LiveKitDeps {
  return { ...defaultDeps, ...override };
}

/** Test seam. `undefined` restores the real ones. */
export function setLiveKitDepsForTests(deps: Partial<LiveKitDeps> | undefined): void {
  override = deps;
}

export const dbOf = getDb;
