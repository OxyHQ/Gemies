/**
 * Read-only: how many Oxy Updates manifest checks the Gemies and Alia apps' installed builds made per day, by
 * runtime version and the update they run (`GET /updates/v1/check-counts`, oxy #2781). It shows whether devices
 * still run an update from before an API change their old code would misread.
 *
 * Calls Oxy as this service, with the task's own workload identity (`lib/oxy.ts`), never a person's session. Oxy
 * answers with aggregated counts only (no device, IP or user), and this prints them on one line:
 * `GEMIES_UPDATE_CHECK_COUNTS {json}`. An application this credential may not read is reported with its status,
 * not as zero.
 *
 *   bun packages/api/dist/scripts/update-check-counts.js --days=7
 */
import { pathToFileURL } from 'node:url';
import { oxy } from '../lib/oxy.js';

/** The Oxy applications whose apps ship OTA updates, by name. */
export const UPDATE_CHECK_APPLICATIONS = {
  gemies: 'a419815f0a04c0442edebc8a',
  alia: '6a2f851751b784a86fd0e934',
} as const;

export interface UpdateCheckCount {
  readonly day: string;
  readonly runtimeVersion: string;
  readonly updateId: string;
  readonly count: number;
}

export type ApplicationCounts =
  | { readonly applicationId: string; readonly counts: UpdateCheckCount[] }
  | { readonly applicationId: string; readonly error: { status: number | null; message: string } };

type Fetch = (applicationId: string, days: number) => Promise<unknown>;

/** Oxy's answer read as counts: `{ data: { counts } }` or `{ counts }`; anything else is refused. */
export function readCounts(body: unknown): UpdateCheckCount[] {
  const envelope = body as { data?: { counts?: unknown }; counts?: unknown } | null;
  const counts = envelope?.data?.counts ?? envelope?.counts;
  if (!Array.isArray(counts)) throw new Error('Oxy answered without counts');
  return counts.map((row: Record<string, unknown>) => ({
    day: String(row.day),
    runtimeVersion: String(row.runtimeVersion),
    updateId: String(row.updateId),
    count: Number(row.count),
  }));
}

/** Each application's counts over the last `days` days, or why they could not be read. */
export async function updateCheckCounts(
  fetchCounts: Fetch,
  days: number,
): Promise<Record<string, ApplicationCounts>> {
  const out: Record<string, ApplicationCounts> = {};
  for (const [name, applicationId] of Object.entries(UPDATE_CHECK_APPLICATIONS)) {
    try {
      out[name] = { applicationId, counts: readCounts(await fetchCounts(applicationId, days)) };
    } catch (error: unknown) {
      const status =
        (error as { status?: unknown; response?: { status?: unknown } })?.status ??
        (error as { response?: { status?: unknown } })?.response?.status;
      out[name] = {
        applicationId,
        error: {
          status: typeof status === 'number' ? status : null,
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }
  return out;
}

function daysArg(): number {
  const raw = process.argv.find((arg) => arg.startsWith('--days='))?.slice('--days='.length) ?? '7';
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 90)
    throw new Error('--days is an integer from 1 to 90');
  return days;
}

async function main(): Promise<void> {
  const days = daysArg();
  const report = await updateCheckCounts(
    (applicationId, span) =>
      oxy.serviceRequest(
        'GET',
        `/updates/v1/check-counts?applicationId=${encodeURIComponent(applicationId)}&days=${span}`,
      ),
    days,
  );
  console.log(`GEMIES_UPDATE_CHECK_COUNTS ${JSON.stringify({ days, applications: report })}`);
  oxy.dispose();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
