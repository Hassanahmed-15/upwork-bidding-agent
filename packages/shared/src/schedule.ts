import { z } from 'zod';

export const TIME_OF_DAY_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const ScheduleSchema = z.object({
  time_of_day: z.string().regex(TIME_OF_DAY_RE, 'Use 24h HH:MM'),
  timezone: z.string().min(1),
  enabled: z.boolean().default(true),
});
export type Schedule = z.infer<typeof ScheduleSchema>;

export const DEFAULT_SCHEDULE_TIMES = ['09:00', '14:00', '21:00'] as const;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function wallClockIn(date: Date, timeZone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
export function tzOffsetMs(date: Date, timeZone: string): number {
  const w = wallClockIn(date, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Convert a wall-clock time in `timeZone` to a UTC Date. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset1 = tzOffsetMs(new Date(guess), timeZone);
  let result = guess - offset1;
  const offset2 = tzOffsetMs(new Date(result), timeZone);
  if (offset2 !== offset1) result = guess - offset2;
  return new Date(result);
}

function parseHm(t: string): [number, number] {
  const m = t.match(TIME_OF_DAY_RE);
  if (!m) throw new Error(`Invalid time of day: ${t}`);
  return [Number(m[1]), Number(m[2])];
}

/** Most recent scheduled instant at or before `now`. */
export function previousOccurrence(timeOfDay: string, timeZone: string, now: Date = new Date()): Date {
  const [h, m] = parseHm(timeOfDay);
  const w = wallClockIn(now, timeZone);
  let candidate = zonedToUtc(w.year, w.month, w.day, h, m, timeZone);
  if (candidate.getTime() > now.getTime()) {
    const y = new Date(Date.UTC(w.year, w.month - 1, w.day - 1));
    candidate = zonedToUtc(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), h, m, timeZone);
  }
  return candidate;
}

/** Next scheduled instant strictly after `now`. */
export function nextOccurrence(timeOfDay: string, timeZone: string, now: Date = new Date()): Date {
  const [h, m] = parseHm(timeOfDay);
  const w = wallClockIn(now, timeZone);
  let candidate = zonedToUtc(w.year, w.month, w.day, h, m, timeZone);
  if (candidate.getTime() <= now.getTime()) {
    const t = new Date(Date.UTC(w.year, w.month - 1, w.day + 1));
    candidate = zonedToUtc(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), h, m, timeZone);
  }
  return candidate;
}

/**
 * A run is "due" when its most recent occurrence happened after the last run and
 * within the grace window. The grace window lets a Mac that was asleep at 9:00
 * catch up when it wakes at 10:30, without replaying stale runs from yesterday.
 */
export function isRunDue(
  schedule: Pick<Schedule, 'time_of_day' | 'timezone' | 'enabled'>,
  lastRunAt: Date | null,
  now: Date = new Date(),
  graceMinutes = 180,
): boolean {
  if (!schedule.enabled) return false;
  const prev = previousOccurrence(schedule.time_of_day, schedule.timezone, now);
  if (now.getTime() - prev.getTime() > graceMinutes * 60_000) return false;
  return !lastRunAt || lastRunAt.getTime() < prev.getTime();
}

/**
 * Convert schedule times from the configured zone into the Mac's local zone, for
 * launchd StartCalendarInterval entries (launchd only understands local time).
 */
export function toLocalCalendarIntervals(
  schedules: Pick<Schedule, 'time_of_day' | 'timezone' | 'enabled'>[],
  localTimeZone: string,
  now: Date = new Date(),
): { Hour: number; Minute: number }[] {
  const seen = new Set<string>();
  const out: { Hour: number; Minute: number }[] = [];
  for (const s of schedules) {
    if (!s.enabled) continue;
    const next = nextOccurrence(s.time_of_day, s.timezone, now);
    const w = wallClockIn(next, localTimeZone);
    const key = `${w.hour}:${w.minute}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ Hour: w.hour, Minute: w.minute });
  }
  return out.sort((a, b) => a.Hour * 60 + a.Minute - (b.Hour * 60 + b.Minute));
}
