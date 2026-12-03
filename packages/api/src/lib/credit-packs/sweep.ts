/** The timer that settles credit-pack orders nobody is watching. */
import { log } from '../logger.js';
import { sweepCreditPackOrders } from './orders.js';

const SWEEP_INTERVAL_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export function startCreditPackSweep(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void sweepCreditPackOrders()
      .catch((error: unknown) => log.credits.warn({ err: error }, 'Credit pack sweep failed'))
      .finally(() => {
        running = false;
      });
  }, SWEEP_INTERVAL_MS);
  timer.unref();
}

export function stopCreditPackSweep(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
