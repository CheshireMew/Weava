const dayMs = 86400000;
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
export function shiftDay(day: string, amount: number) {
  return new Date(Date.parse(day) + amount * dayMs).toISOString().slice(0, 10);
}
export function dayInZone(date: Date, zone: string) {
  let formatter = dayFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    if (dayFormatters.size >= 16) dayFormatters.delete(dayFormatters.keys().next().value!);
    dayFormatters.set(zone, formatter);
  }
  return formatter.format(date);
}
const dayBoundaries = new Map<string, string>();
export function dayStart(day: string, zone: string) {
  const key = zone + '/' + day;
  const known = dayBoundaries.get(key);
  if (known) return known;
  // Midnight may be missing or repeated. Find the first instant of the
  // requested civil date (or of the next date if the entire day was skipped).
  const target = Date.parse(day);
  let lo = target - dayMs, hi = target + dayMs;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (dayInZone(new Date(mid), zone) < day) lo = mid + 1;
    else hi = mid;
  }
  const result = new Date(lo).toISOString();
  if (dayBoundaries.size >= 4096) dayBoundaries.delete(dayBoundaries.keys().next().value!);
  dayBoundaries.set(key, result);
  return result;
}
export const validDay = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
