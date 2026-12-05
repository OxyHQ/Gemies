import type { CallUsage } from '../types.js';

/**
 * LiveKit SIP is metered by the second: the line is billed for as long as it is up, and the
 * carrier's price for a minute is prorated. A carrier that rounds up says so in its own price
 * (`sip_trunks.carrier_usd_per_minute` is what it actually charges per minute of this trunk).
 */
export function livekitMeter(input: {
  readonly durationSeconds: number;
  readonly providerUsdPerMinute: number | null;
}): CallUsage {
  const seconds = Math.max(0, Math.round(input.durationSeconds));
  return {
    billableSeconds: seconds,
    providerCostUsd:
      input.providerUsdPerMinute === null ? null : (input.providerUsdPerMinute * seconds) / 60,
  };
}
