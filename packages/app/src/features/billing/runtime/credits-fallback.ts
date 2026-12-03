import { useCreditsFallbackStore } from '@/features/billing/runtime/credits-fallback-store';
import { useCredits } from '@/features/billing/runtime/use-credits';

/**
 * Whether the notice shows: a turn ran on the fallback and the person still holds no credits. It
 * goes the moment a refill or a purchase lands in the balance — no turn needed to clear it.
 */
export function useCreditsFallbackNotice(): boolean {
  const active = useCreditsFallbackStore((state) => state.active);
  const { data } = useCredits();
  if (!active) return false;
  const available = (data?.credits ?? 0) + (data?.productAllowance?.remaining ?? 0);
  return available <= 0;
}
