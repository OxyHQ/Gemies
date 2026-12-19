import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/oxy.js', () => ({ oxy: {} }));

const { readCounts, updateCheckCounts, UPDATE_CHECK_APPLICATIONS } = await import(
  './update-check-counts.js'
);

const row = { day: '2026-12-20', runtimeVersion: '1.3.0', updateId: 'u-1', count: 12 };

describe('the update-check counts report', () => {
  it('reads both apps’ counts from Oxy’s envelope, as aggregated rows only', async () => {
    const asked: string[] = [];
    const report = await updateCheckCounts(async (applicationId, days) => {
      asked.push(`${applicationId}:${days}`);
      return { data: { counts: [{ ...row, extra: 'dropped' }] } };
    }, 7);
    expect(asked).toEqual([
      `${UPDATE_CHECK_APPLICATIONS.gemies}:7`,
      `${UPDATE_CHECK_APPLICATIONS.alia}:7`,
    ]);
    expect(report.gemies).toEqual({
      applicationId: UPDATE_CHECK_APPLICATIONS.gemies,
      counts: [row],
    });
  });

  it('reports an app this credential may not read with its status, never as zero counts', async () => {
    const report = await updateCheckCounts(async (applicationId) => {
      if (applicationId === UPDATE_CHECK_APPLICATIONS.gemies)
        throw Object.assign(
          new Error('Service credential is not authorized for this application'),
          {
            status: 403,
          },
        );
      return { counts: [row] };
    }, 7);
    expect(report.gemies).toEqual({
      applicationId: UPDATE_CHECK_APPLICATIONS.gemies,
      error: { status: 403, message: 'Service credential is not authorized for this application' },
    });
    expect(report.alia).toMatchObject({ counts: [row] });
  });

  it('refuses an answer without counts', () => {
    expect(() => readCounts({ data: {} })).toThrow('Oxy answered without counts');
  });
});
