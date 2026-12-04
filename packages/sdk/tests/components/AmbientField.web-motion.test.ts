import { describe, expect, it } from 'vitest';
import { FLOURISHES, PULSE_DURATION } from '../../src/components/ambient-field-shared';
import { restEasings } from '../../src/components/ambient-rest-curves.generated';

describe('the browser compositor’s resting field', () => {
  it.each(FLOURISHES.map((blob, i) => [i, blob.amp] as const))(
    'keeps circle %i within a tenth of a CSS pixel of the native beat on mobile',
    (index, reach) => {
      const samples = restEasings[index].slice('linear('.length, -1).split(',').map(Number);
      const period = 63_000;
      const step = period / (samples.length - 1);
      let maxRimError = 0;
      for (let t = 0; t < period; t += 5) {
        const i = Math.floor(t / step);
        const fraction = t / step - i;
        const scale = 1 + 0.05 * (samples[i] * (1 - fraction) + samples[i + 1] * fraction);
        const breath = 0.065 - 0.025 * Math.cos((2 * Math.PI * t) / 7000);
        const pulse = (1 - Math.cos((Math.PI * t) / PULSE_DURATION)) / 2;
        const native = 1 + breath * (0.3 * reach + 0.3 * (pulse - 0.5));
        maxRimError = Math.max(maxRimError, Math.abs(scale - native) * 215);
      }
      expect(samples[0]).toBe(samples.at(-1));
      expect(maxRimError).toBeLessThan(0.1);
    },
  );
});
