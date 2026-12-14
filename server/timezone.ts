const DEFAULT_TZ = 'America/New_York';

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz?: string): string {
  if (tz && isValidTimeZone(tz)) return tz;
  return DEFAULT_TZ;
}

/**
 * Extracts wall-clock YYYY-MM-DD, HH:mm, and dayIndex (0=Sun..6=Sat) for an instant in a given IANA timeZone.
 */
export function getZonedParts(dateObj: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
  timeStr: string;
  dayIndex: number;
} {
  const tz = normalizeTimeZone(timeZone);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(dateObj);
  const lookup: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') lookup[p.type] = p.value;
  }
  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  const hour = Number(lookup.hour) % 24;
  const minute = Number(lookup.minute);
  const second = Number(lookup.second);
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    dayIndex: weekdayMap[lookup.weekday] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

/**
 * Computes exact UTC offset in minutes (e.g. -240 for EDT, -300 for EST) for a specific UTC instant in a timezone.
 */
export function getTimeZoneOffsetMinutes(utcMs: number, timeZone: string): number {
  const p = getZonedParts(new Date(utcMs), timeZone);
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtcMs - utcMs) / 60000);
}

/**
 * Converts a wall-clock YYYY-MM-DD + HH:mm in `timeZone` into exact UTC epoch milliseconds,
 * accurately respecting DST spring-forward and fall-back transitions.
 */
export function zonedWallClockToUtcMs(dateStr: string, timeStr: string, timeZone: string): number {
  const tz = normalizeTimeZone(timeZone);
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  if (!y || !m || !d) return NaN;
  const naiveUtc = Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0, 0);
  // Two-pass fixed-point iteration handles DST boundaries cleanly
  const off1 = getTimeZoneOffsetMinutes(naiveUtc, tz);
  const cand1 = naiveUtc - off1 * 60000;
  const off2 = getTimeZoneOffsetMinutes(cand1, tz);
  return naiveUtc - off2 * 60000;
}

/**
 * Formats YYYY-MM-DDTHH:mm:00+/-HH:MM offset string in `timeZone` for Google Calendar event start/end.
 */
export function formatZonedRfc3339(dateStr: string, timeStr: string, timeZone: string): string {
  const tz = normalizeTimeZone(timeZone);
  const utcMs = zonedWallClockToUtcMs(dateStr, timeStr, tz);
  const offsetMin = Number.isNaN(utcMs) ? -300 : getTimeZoneOffsetMinutes(utcMs, tz);
  const sign = offsetMin >= 0 ? '+' : '-';
  const absM = Math.abs(offsetMin);
  const oh = String(Math.floor(absM / 60)).padStart(2, '0');
  const om = String(absM % 60).padStart(2, '0');
  return `${dateStr}T${timeStr}:00${sign}${oh}:${om}`;
}

/**
 * Adds N calendar days to a YYYY-MM-DD string safely (timezone-independent calendar arithmetic).
 */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function dayOfWeekForDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

/**
 * Computes exact 24 hours prior to lesson start time in the teacher/appointment timezone.
 * Respects DST shifts (e.g., Thursday 4:00 PM EDT -> Wednesday 4:00 PM EDT; across DST transition it uses exact UTC timestamp of lessonStart - 24h).
 */
export function computeExact24hBeforeIso(dateStr: string, timeStr: string, timeZone: string): string {
  const lessonUtcMs = zonedWallClockToUtcMs(dateStr, timeStr, timeZone);
  if (Number.isNaN(lessonUtcMs)) {
    return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  }
  return new Date(lessonUtcMs - 24 * 60 * 60 * 1000).toISOString();
}
