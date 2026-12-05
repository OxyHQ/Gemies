/**
 * What a gemie can do on an inbound call besides hang up (docs/calls-api.md, "Callers"):
 * take a message for its owner, and, when its owner turned per-caller memory on, remember what a
 * caller says and read it back.
 *
 * **Personal data is gated here, on the server, not in the prompt.** A caller's `topic` and
 * `preference` records personalise a call (tone, where they left off) and are returned to anybody
 * calling from that number. Everything else a gemie stores about a caller (`name`, `order`,
 * `address`, `appointment`, `contact`) is read back only once that caller has proved they hold the
 * number during THIS call, with a code texted to it, or when the business's own check says so. A
 * caller ID can be spoofed, so a number that calls is never proof of who calls.
 */

import { type Tool, tool } from 'ai';
import { z } from 'zod';
import type { CallRow } from '../../db/calls/callRepository.js';
import {
  callerVerifiedOnCall,
  insertCallerRecord,
  insertMessage,
  latestOpenChallenge,
  listCallerRecords,
  type CallerRecordRow,
} from '../../db/calls/phoneAccessRepository.js';
import { getDb } from '../../db/index.js';
import { CallRefusal } from '../../domain/call.js';
import { declareToolEffect } from '../agent/tool-effects.js';
import { getErrorMessage } from '../errors/index.js';
import { checkCode, sendCode } from './trusted-numbers.js';

export const PERSONALISING_KINDS = [
  'topic',
  'preference',
] as const satisfies readonly CallerRecordRow['kind'][];
/** Personal data of a caller: never read back without verification. */
export const PERSONAL_KINDS = [
  'name',
  'order',
  'address',
  'appointment',
  'contact',
] as const satisfies readonly CallerRecordRow['kind'][];

export interface InboundToolContext {
  readonly call: Pick<CallRow, 'id' | 'agentId' | 'oxyUserId'>;
  readonly ownerOxyUserId: string;
  readonly groupId: string | null;
  /** E.164, from the carrier; null when withheld. */
  readonly callerNumber: string | null;
  readonly perCallerMemory: boolean;
}

/** A business's own way of knowing who is calling (an order number the caller gave, say). Default: no. */
export type BusinessCheck = (context: InboundToolContext) => Promise<boolean>;

let businessCheck: BusinessCheck = async () => false;
/** Register the business-defined check. Nothing registers one today: personal data needs the SMS code. */
export function registerBusinessCheck(check: BusinessCheck): void {
  businessCheck = check;
}

const MAX_TEXT = 1_000;

export async function takeMessage(
  context: InboundToolContext,
  input: { text: string; callerName?: string },
): Promise<string> {
  const text = input.text.trim().slice(0, MAX_TEXT);
  if (!text) throw new CallRefusal('invalid_request', 'There is no message to take.');
  await insertMessage(getDb(), {
    agentId: context.call.agentId,
    dataControllerOwnerId: context.ownerOxyUserId,
    groupId: context.groupId,
    callerNumber: context.callerNumber,
    callerName: input.callerName?.trim().slice(0, 120) || null,
    text,
    callId: context.call.id,
  });
  return 'The message is saved for them. Tell the caller it will be passed on.';
}

export async function rememberAboutCaller(
  context: InboundToolContext,
  input: { kind: CallerRecordRow['kind']; content: string },
): Promise<string> {
  if (!context.perCallerMemory || !context.callerNumber)
    throw new CallRefusal('not_enabled', 'You do not keep notes about callers.');
  const content = input.content.trim().slice(0, MAX_TEXT);
  if (!content) throw new CallRefusal('invalid_request', 'There is nothing to remember.');
  await insertCallerRecord(getDb(), {
    agentId: context.call.agentId,
    dataControllerOwnerId: context.ownerOxyUserId,
    groupId: context.groupId,
    callerNumber: context.callerNumber,
    kind: input.kind,
    content,
    callId: context.call.id,
  });
  return 'Noted. Only what the caller said, for next time.';
}

/** Whether this caller has proved they hold the number on this call, or the business says so. */
export async function callerIsVerified(context: InboundToolContext): Promise<boolean> {
  if (!context.callerNumber) return false;
  return (
    (await callerVerifiedOnCall(getDb(), context.call.id, context.callerNumber)) ||
    (await businessCheck(context))
  );
}

export interface CallerRecall {
  readonly personalising: readonly string[];
  /** Personal data, only when the caller is verified. */
  readonly personal: readonly string[];
  readonly withheld: boolean;
}

export async function recallAboutCaller(context: InboundToolContext): Promise<CallerRecall> {
  if (!context.perCallerMemory || !context.callerNumber)
    return { personalising: [], personal: [], withheld: false };
  const rows = await listCallerRecords(getDb(), {
    agentId: context.call.agentId,
    callerNumber: context.callerNumber,
  });
  const personalising = rows.filter((row) =>
    (PERSONALISING_KINDS as readonly string[]).includes(row.kind),
  );
  const personalRows = rows.filter((row) =>
    (PERSONAL_KINDS as readonly string[]).includes(row.kind),
  );
  const verified = personalRows.length > 0 && (await callerIsVerified(context));
  return {
    personalising: personalising.map((row) => `${row.kind}: ${row.content}`),
    personal: verified ? personalRows.map((row) => `${row.kind}: ${row.content}`) : [],
    withheld: personalRows.length > 0 && !verified,
  };
}

/** What goes in the prompt of a call: only what personalises. Never personal data, verified or not. */
export async function callerSummary(context: InboundToolContext): Promise<string> {
  if (!context.perCallerMemory || !context.callerNumber) return '';
  const rows = await listCallerRecords(getDb(), {
    agentId: context.call.agentId,
    callerNumber: context.callerNumber,
    kinds: PERSONALISING_KINDS,
  });
  if (rows.length === 0) return '';
  return [
    '## What this caller has told you before (tone and topics only)',
    ...rows.slice(0, 10).map((row) => `- ${row.kind}: ${row.content.replace(/\s+/g, ' ')}`),
    'Use it to be friendly and to pick up where they left off. Never read an address, an order, an appointment or contact details back to them: those need them to confirm the number first.',
  ].join('\n');
}

export async function startCallerCheck(context: InboundToolContext): Promise<string> {
  if (!context.callerNumber)
    throw new CallRefusal('number_not_allowed', 'There is no number to send a code to.');
  await sendCode({
    purpose: 'caller_check',
    ownerOxyUserId: context.ownerOxyUserId,
    agentId: context.call.agentId,
    callId: context.call.id,
    phoneNumber: context.callerNumber,
  });
  return 'A code was sent to the number they are calling from. Ask them to read it out.';
}

export async function finishCallerCheck(
  context: InboundToolContext,
  code: string,
): Promise<string> {
  if (!context.callerNumber)
    throw new CallRefusal('number_not_allowed', 'There is no number to check.');
  const open = await latestOpenChallenge(getDb(), context.call.id, context.callerNumber);
  if (!open) throw new CallRefusal('invalid_request', 'No code is waiting. Send one first.');
  await checkCode(open.id, code, {
    purpose: 'caller_check',
    ownerOxyUserId: context.ownerOxyUserId,
    callId: context.call.id,
  });
  return 'That is right: they hold this number.';
}

/** The tools of an inbound call, built per call. */
export function buildInboundTools(context: InboundToolContext) {
  const run = async (work: () => Promise<unknown>): Promise<string> => {
    try {
      const out = await work();
      return typeof out === 'string' ? out : JSON.stringify(out);
    } catch (err) {
      return err instanceof CallRefusal
        ? `Error (${err.code}): ${err.message}`
        : `Error: ${getErrorMessage(err)}`;
    }
  };
  // biome-ignore lint/suspicious/noExplicitAny: a tool's input type is its own
  const tools: Record<string, Tool<any, any>> = {
    take_message: declareToolEffect(
      tool({
        description: 'Save a message from the caller for the person you work for.',
        inputSchema: z.object({
          text: z.string().max(MAX_TEXT),
          callerName: z.string().max(120).optional(),
        }),
        execute: async (input) => run(() => takeMessage(context, input)),
      }),
      'internal',
    ),
  };
  if (context.perCallerMemory && context.callerNumber) {
    tools.caller_notes = declareToolEffect(
      tool({
        description:
          'Notes about this caller, from what they said on calls. remember: kind and content. recall: what you may say back; personal details only come back once the caller has confirmed their number.',
        inputSchema: z.object({
          action: z.enum(['remember', 'recall']),
          kind: z
            .enum(['topic', 'preference', 'name', 'order', 'address', 'appointment', 'contact'])
            .optional(),
          content: z.string().max(MAX_TEXT).optional(),
        }),
        execute: async (input) =>
          run(() =>
            input.action === 'recall'
              ? recallAboutCaller(context)
              : rememberAboutCaller(context, {
                  kind: input.kind ?? 'topic',
                  content: input.content ?? '',
                }),
          ),
      }),
      'internal',
    );
    tools.verify_caller = declareToolEffect(
      tool({
        description:
          'Confirm that the caller holds the number they are calling from: send_code texts it a code, check_code takes the code they read out.',
        inputSchema: z.object({
          action: z.enum(['send_code', 'check_code']),
          code: z.string().max(12).optional(),
        }),
        execute: async (input) =>
          run(() =>
            input.action === 'send_code'
              ? startCallerCheck(context)
              : finishCallerCheck(context, input.code ?? ''),
          ),
      }),
      'internal',
    );
  }
  return tools;
}
