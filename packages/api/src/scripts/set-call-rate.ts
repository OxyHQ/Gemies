/**
 * Write a Gemie phone price (`call_rates`) the only way it may be written: through the margin guard
 * and the 30-day notice (`lib/calls/rates-admin.ts`).
 *
 *   bun src/scripts/set-call-rate.ts --kind=usage --provider=livekit --carrier=telnyx --country=US \
 *     --destination=mobile --retail-eur=0.25 --platform-usd=0.004 --voice-model-usd=0.08 \
 *     --carrier-usd=0.012 --effective-from=2027-01-15 [--status=active] [--no-announce]
 *
 * Retail is in euros, VAT included (a line fee is per month, a usage rate per minute); the costs
 * are in US dollars per minute (per month for a line fee). Needs `DATABASE_URL`.
 */

import { connectPostgres, closePostgres } from '../db/index.js';
import { writeCallRate, RateWriteRefused } from '../lib/calls/rates-admin.js';
import type { CALL_PROVIDERS, DESTINATION_TYPES } from '../domain/call.js';

const arg = (name: string): string | undefined =>
  process.argv.find((entry) => entry.startsWith(`--${name}=`))?.slice(name.length + 3);
const required = (name: string): string => {
  const value = arg(name);
  if (value === undefined) throw new Error(`--${name} is required`);
  return value;
};
const micros = (name: string, fallback?: string): number =>
  Math.round(Number(arg(name) ?? fallback ?? required(name)) * 1_000_000);

async function main(): Promise<void> {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('DATABASE_URL is not set');
  const kind = required('kind') as 'usage' | 'line_fee';
  const provider = required('provider') as (typeof CALL_PROVIDERS)[number];
  const destination = arg('destination') as (typeof DESTINATION_TYPES)[number] | undefined;
  try {
    const row = await writeCallRate(
      {
        kind,
        provider,
        ...(arg('carrier') ? { carrier: arg('carrier') as string } : {}),
        country: required('country'),
        destinationType: kind === 'line_fee' ? null : (destination ?? null),
        retailEurMicros: micros('retail-eur'),
        costPlatformUsdMicros: micros('platform-usd', '0'),
        costVoiceModelUsdMicros: micros('voice-model-usd', '0'),
        costCarrierUsdMicros: micros('carrier-usd', '0'),
        status: (arg('status') as 'proposal' | 'active' | undefined) ?? 'active',
        effectiveFrom: new Date(required('effective-from')),
        ...(arg('notes') ? { notes: arg('notes') as string } : {}),
      },
      { announce: !process.argv.includes('--no-announce') },
    );
    console.log(`Written: ${row.id}, effective ${row.effectiveFrom.toISOString()}`);
  } catch (error) {
    if (error instanceof RateWriteRefused) {
      console.error(`Refused (${error.reason}): ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  } finally {
    await closePostgres();
  }
}

await main();
