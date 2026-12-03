import { describe, expect, it } from 'vitest';
import { awaitingApproval } from '../../../domain/action-approval.js';
import { approvalReceipt } from '../policy.js';

const record = { id: 'draft-1', result: null, error: null };

describe('approval state and continuation receipts', () => {
  it.each(['pending', 'approved', 'executing'] as const)(
    'leaves %s open without reporting dispatch',
    (status) => {
      expect(awaitingApproval(status)).toBe(true);
      expect(approvalReceipt({ ...record, status })).toMatchObject({
        status: 'awaiting_approval',
        approvalId: record.id,
      });
    },
  );

  it.each([
    ['rejected', 'Do not retry, reword, delegate or use another route for this request'],
    ['expired', 'The person can ask for a new draft in a new message'],
  ] as const)(
    'closes the %s draft with the appropriate continuation receipt',
    (status, message) => {
      expect(awaitingApproval(status)).toBe(false);
      expect(approvalReceipt({ ...record, status })).toMatchObject({
        status,
        message: expect.stringContaining(message),
      });
    },
  );

  it('reports the actual provider receipt after dispatch', () => {
    const result = { messageId: 'message-1' };
    expect(awaitingApproval('executed')).toBe(false);
    expect(approvalReceipt({ ...record, status: 'executed', result })).toEqual({
      status: 'executed',
      result,
    });
  });

  it('reports dispatch failure as terminal', () => {
    const error = 'The provider outcome is unknown.';
    expect(awaitingApproval('failed')).toBe(false);
    expect(approvalReceipt({ ...record, status: 'failed', error })).toMatchObject({
      status: 'failed',
      error,
      message: expect.stringContaining('Do not retry'),
    });
  });
});
