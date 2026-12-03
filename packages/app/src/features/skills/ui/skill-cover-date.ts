let formatter: Intl.DateTimeFormat | undefined;

export function formatCoverDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  formatter ??= new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
  return formatter.format(date);
}
