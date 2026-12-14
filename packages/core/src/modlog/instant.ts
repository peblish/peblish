// A page's position carries a row's time as Postgres prints a timestamptz (microseconds kept,
// which a JavaScript Date drops), and the next page's query casts it back. Read strictly here, so
// only text that names one real instant ever reaches that cast.

const pattern = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2})(?::?(\d{2}))?)$/;

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Whether `text` is a timestamptz as Postgres prints it (or ISO 8601 with T and Z): a real day and time with its offset. */
export function isInstantText(text: string): boolean {
  const parts = pattern.exec(text);
  if (!parts) return false;
  const [year, month, day, hour, minute, second, offsetHours, offsetMinutes] = parts.slice(1).map((part) => Number(part ?? 0));
  if (year === undefined || month === undefined || day === undefined) return false;
  const within = (value: number | undefined, low: number, high: number) => value !== undefined && value >= low && value <= high;
  return (
    within(year, 1, 9999) &&
    within(month, 1, 12) &&
    within(day, 1, daysIn(year, month)) &&
    within(hour, 0, 23) &&
    within(minute, 0, 59) &&
    within(second, 0, 59) &&
    within(offsetHours, 0, 15) &&
    within(offsetMinutes, 0, 59)
  );
}
