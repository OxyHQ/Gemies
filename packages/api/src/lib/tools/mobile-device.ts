import { setTimeout as sleep } from 'node:timers/promises';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import type { ApiDatabase } from '../../db/index.js';
import {
  devicesForAgent,
  enqueueMobileAction,
  getMobileActionResult,
  retireMobileAction,
} from '../../db/devices/mobileDevices.js';
import {
  DEVICE_CAPABILITIES,
  deviceInputs,
  type DeviceCapability,
} from '../../domain/mobile-device.js';
import { declareToolEffect } from '../agent/tool-effects.js';

const descriptions: Record<DeviceCapability, string> = {
  contacts:
    'Look up a named contact on the paired phone. Search only for the contact requested by the person.',
  calls:
    'Open the system Phone app with a regular telephone number. The person places the call on the phone.',
  messages: 'Prepare a text message in the phone’s system composer. The person sends it there.',
  location: 'Get the current position of the paired phone while Gemies is open.',
  calendar: 'Look up calendar events on the phone in a specified interval of at most seven days.',
};

export async function buildMobileDeviceTools(
  db: ApiDatabase,
  owner: string,
  agentId: string,
): Promise<ToolSet> {
  const devices = await devicesForAgent(db, owner, agentId);
  const tools: ToolSet = {};
  for (const capability of DEVICE_CAPABILITIES) {
    const eligible = devices.filter((d) => d.capabilities.includes(capability));
    if (!eligible.length) continue;
    const ids = eligible.map((d) => d.id) as [string, ...string[]];
    tools[`phone_${capability}`] = declareToolEffect(
      tool({
        description: descriptions[capability],
        inputSchema: z
          .object({
            deviceId: z
              .enum(ids)
              .describe(
                `Paired devices: ${JSON.stringify(eligible.map(({ id, name }) => ({ id, name })))}`,
              ),
            input: deviceInputs[capability],
          })
          .strict(),
        execute: async ({ deviceId, input }, { abortSignal }) => {
          abortSignal?.throwIfAborted();
          const end = Date.now() + 45_000;
          const request = await enqueueMobileAction(
            db,
            owner,
            agentId,
            deviceId,
            capability,
            input,
            new Date(end),
          );
          if (!request)
            return {
              ok: false,
              detail: 'This phone is unavailable or its permission has changed.',
            };
          try {
            while (Date.now() < end) {
              await sleep(650, undefined, { signal: abortSignal });
              const answer = await getMobileActionResult(db, request);
              if (!answer)
                return { ok: false, detail: 'The phone was unlinked or its permission changed.' };
              if (answer.ok !== null) return answer;
            }
            return { ok: false, detail: 'The phone did not answer before this request expired.' };
          } finally {
            await retireMobileAction(db, request);
          }
        },
      }),
      capability === 'messages' || capability === 'calls' ? 'reversible' : 'read',
    );
  }
  return tools;
}
