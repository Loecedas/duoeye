const DEFAULT_TIMEZONE = 'Asia/Shanghai';

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const offsetFormatterCache = new Map<string, Intl.DateTimeFormat>();

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
}

function getDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone,
    });
    dateFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getOffsetFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = offsetFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
    });
    offsetFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

export function sanitizeTimeZone(rawTimeZone: string | null | undefined): string {
  const candidate = typeof rawTimeZone === 'string' ? rawTimeZone.trim() : '';
  if (!candidate) return DEFAULT_TIMEZONE;

  try {
    getDateFormatter(candidate).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function getDateKeyInTimeZone(
  date: Date | number,
  rawTimeZone: string | null | undefined = DEFAULT_TIMEZONE,
): string {
  const timeZone = sanitizeTimeZone(rawTimeZone);
  const normalizedDate = typeof date === 'number' ? new Date(date) : date;

  if (!(normalizedDate instanceof Date) || Number.isNaN(normalizedDate.getTime())) {
    return '1970-01-01';
  }

  try {
    return getDateFormatter(timeZone).format(normalizedDate);
  } catch {
    return normalizedDate.toISOString().slice(0, 10);
  }
}

export function getZonedDateParts(
  date: Date | number,
  rawTimeZone: string | null | undefined = DEFAULT_TIMEZONE,
): ZonedDateParts {
  const timeZone = sanitizeTimeZone(rawTimeZone);
  const normalizedDate = typeof date === 'number' ? new Date(date) : date;
  const safeDate = normalizedDate instanceof Date && !Number.isNaN(normalizedDate.getTime())
    ? normalizedDate
    : new Date(0);

  try {
    const parts = getDateFormatter(timeZone).formatToParts(safeDate);
    const year = Number(parts.find((p) => p.type === 'year')?.value || '1970');
    const month = Number(parts.find((p) => p.type === 'month')?.value || '1');
    const day = Number(parts.find((p) => p.type === 'day')?.value || '1');
    return { year, month, day };
  } catch {
    return {
      year: safeDate.getUTCFullYear(),
      month: safeDate.getUTCMonth() + 1,
      day: safeDate.getUTCDate(),
    };
  }
}

export function getDateKeyFromParts(parts: ZonedDateParts): string {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function addCalendarDays(parts: ZonedDateParts, days: number): ZonedDateParts {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export function getTimeZoneOffsetMinutes(
  date: Date | number,
  rawTimeZone: string | null | undefined = DEFAULT_TIMEZONE,
): number {
  const timeZone = sanitizeTimeZone(rawTimeZone);
  const normalizedDate = typeof date === 'number' ? new Date(date) : date;

  try {
    const parts = getOffsetFormatter(timeZone).formatToParts(normalizedDate);
    const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT';
    const match = offsetPart.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (!match) return 0;
    const sign = match[1] === '-' ? -1 : 1;
    return sign * (parseInt(match[2], 10) * 60 + parseInt(match[3] || '0', 10));
  } catch {
    return 0;
  }
}

/**
 * 返回指定时刻所在时区“当天 00:00:00”的 UTC 毫秒时间戳。
 * 通过两次偏移量校正处理夏令时切换。
 */
export function getStartOfDayInTimezone(
  date: Date | number,
  rawTimeZone: string | null | undefined = DEFAULT_TIMEZONE,
): number {
  const timeZone = sanitizeTimeZone(rawTimeZone);
  const normalizedDate = typeof date === 'number' ? new Date(date) : date;
  const parts = getZonedDateParts(normalizedDate, timeZone);
  const utcMidnight = Date.UTC(parts.year, parts.month - 1, parts.day);

  let offset = getTimeZoneOffsetMinutes(new Date(utcMidnight), timeZone);
  let start = utcMidnight - offset * 60_000;
  const refined = getTimeZoneOffsetMinutes(new Date(start), timeZone);
  if (refined !== offset) {
    offset = refined;
    start = utcMidnight - offset * 60_000;
  }

  return start;
}

export function getBrowserTimeZone(): string {
  if (typeof window === 'undefined') return DEFAULT_TIMEZONE;

  try {
    return sanitizeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function isSameTimeZoneDay(
  left: Date | number,
  right: Date | number,
  rawTimeZone: string | null | undefined,
): boolean {
  const timeZone = sanitizeTimeZone(rawTimeZone);
  return getDateKeyInTimeZone(left, timeZone) === getDateKeyInTimeZone(right, timeZone);
}

export { DEFAULT_TIMEZONE };
