import { createHash } from 'node:crypto';

export function fingerprint(value: unknown): string {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_key, item: unknown) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
          : item,
      ),
    )
    .digest('hex');
}

function normalizeTarget(value: string) {
  const trimmed = value.normalize('NFC').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

const TARGET_FIELDS = new Set([
  'to',
  'recipient',
  'recipientid',
  'email',
  'phone',
  'phonenumber',
  'payee',
  'payeeid',
  'destination',
  'channel',
  'channelid',
  'chat',
  'chatid',
  'target',
  'targetid',
  'contact',
  'contactid',
  'threadid',
  'invoiceid',
  'messageid',
  'cc',
  'bcc',
]);
function normalizeInput(value: unknown, target = false): unknown {
  if (typeof value === 'string') {
    return target ? normalizeTarget(value) : value.normalize('NFC').replace(/\r\n/gu, '\n');
  }
  if (Array.isArray(value)) return value.map((item) => normalizeInput(item, target));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, nested]) => {
        const key = name.toLowerCase().replace(/[^a-z0-9]/gu, '');
        return [
          name,
          normalizeInput(
            nested,
            TARGET_FIELDS.has(key) || (target && ['id', 'address', 'value'].includes(key)),
          ),
        ];
      }),
    );
  }
  return value;
}

/** Exact tool, connection, target and normalized payload within one originating request. */
export function approvalIntentFingerprint(input: {
  toolName: string;
  connector?: string;
  binding?: string;
  recipient?: string;
  args: Record<string, unknown>;
}): string {
  const args =
    input.recipient && typeof input.args.to === 'string'
      ? { ...input.args, to: input.recipient }
      : input.args;
  return fingerprint([
    input.toolName,
    input.connector,
    input.binding,
    input.recipient,
    normalizeInput(args),
  ]);
}
