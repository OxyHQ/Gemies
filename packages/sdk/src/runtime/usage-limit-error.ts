export type UsageLimitType = 'credits' | 'rate_limit' | 'model_access';

export interface UsageLimitDetails {
  type: UsageLimitType;
  code: string;
  message: string;
  retryable: boolean;
  retryAfterSeconds?: number;
  suggestedAction?: 'upgrade' | 'wait';
  limitType?: string;
  current?: number;
  limit?: number;
  tier?: string;
  /** When the limit resets, ISO 8601, when the server knows. */
  resetsAt?: string;
  /** The server keeps the message and answers it by itself once the limit resets. */
  autoResume?: boolean;
}

/** `details.limitType` of a usage limit of the model's provider, not of the person's plan. */
export const PROVIDER_USAGE_LIMIT_TYPE = 'provider_usage';

/** The two fields a refusal says about its reset, read off whatever carried them. */
export function usageResetOf(
  error: { resetsAt?: unknown; autoResume?: unknown } | null | undefined,
): Pick<UsageLimitDetails, 'resetsAt' | 'autoResume'> {
  return {
    ...(typeof error?.resetsAt === 'string' ? { resetsAt: error.resetsAt } : {}),
    ...(error?.autoResume === true ? { autoResume: true } : {}),
  };
}

export class UsageLimitError extends Error {
  public details: UsageLimitDetails;

  constructor(details: UsageLimitDetails) {
    super(details.message);
    this.name = 'UsageLimitError';
    this.details = details;
  }

  get isCreditsError(): boolean {
    return this.details.type === 'credits';
  }

  get isRateLimitError(): boolean {
    return this.details.type === 'rate_limit';
  }

  get isModelAccessError(): boolean {
    return this.details.type === 'model_access';
  }

  get shouldShowUpgrade(): boolean {
    return (
      this.details.suggestedAction === 'upgrade' ||
      this.details.type === 'credits' ||
      this.details.type === 'model_access'
    );
  }
}
