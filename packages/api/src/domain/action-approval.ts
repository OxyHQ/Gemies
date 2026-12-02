export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'executing',
  'executed',
  'failed',
  'rejected',
  'expired',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_ORIGINS = ['chat', 'work', 'routine'] as const;
export type ApprovalOrigin = (typeof APPROVAL_ORIGINS)[number];

export interface ApprovalPreview {
  title: string;
  action: 'send' | 'approve';
  fields: { name: string; label: string; value: string }[];
}

export function awaitingApproval(status: ApprovalStatus): boolean {
  return status === 'pending' || status === 'approved' || status === 'executing';
}

/** Carries the initiating request and causal parents through durable work. */
export interface ApprovalScope {
  requestKey: string;
  ancestors: string[];
}

export function approvalOriginKey(origin: ApprovalOrigin, originId: string): string {
  return `${origin}:${originId}`;
}

export interface SharedBotReplyChannel<Platform extends string = string> {
  kind: 'bot';
  platform: Platform;
  identityId: string;
  chatId: string;
  threadId?: string;
}

export type ApprovalReplyChannel =
  | { kind: 'gemie_bot'; identityId: string; platform: 'telegram' }
  | { kind: 'account'; identityId: string; platform: 'telegram' | 'whatsapp'; chatId: string }
  | SharedBotReplyChannel;
