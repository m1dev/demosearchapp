/**
 * Times of stored routes, in one time zone for everyone: US Eastern Time (New York), where the
 * gym is, whatever time zone the phone or the app server is set to. Used by the library server
 * for route IDs and upload times, and by the start screen to show them.
 */

/** The time zone of every route's date and time. */
export const ROUTE_TIME_ZONE = "America/New_York";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A moment's calendar date and clock time in a time zone. */
export interface ZonedParts {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  /** 0 to 23. */
  hour: number;
  minute: number;
  second: number;
}

/**
 * The date and time a moment has in a time zone.
 *
 * @param date - The moment.
 * @param timeZone - An IANA time zone; Eastern Time by default.
 * @returns Year, month, day, hour (0–23), minute and second there.
 */
export function zonedParts(date: Date, timeZone: string = ROUTE_TIME_ZONE): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/**
 * Two digits, with a leading zero.
 *
 * @param n - 0 to 99.
 * @returns "00" to "99".
 */
const two = (n: number): string => String(n).padStart(2, "0");

/**
 * A moment as ISO 8601 in Eastern Time, with its offset: "2026-12-18T18:36:05.644-05:00" in
 * winter, "-04:00" in summer. It names the same moment as the UTC form, and reads as the gym's time.
 *
 * @param date - The moment.
 * @returns The ISO 8601 text.
 */
export function zonedIso(date: Date): string {
  const p = zonedParts(date);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offset = Math.round((wall - (date.getTime() - date.getUTCMilliseconds())) / 60_000);
  const sign = offset < 0 ? "-" : "+";
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}:${two(p.second)}.${ms}`
    + `${sign}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
}

/**
 * A moment's Eastern Time date for a route ID.
 *
 * @param date - The moment.
 * @returns "YYYYMMDD".
 */
export function routeIdDate(date: Date): string {
  const p = zonedParts(date);
  return `${p.year}${two(p.month)}${two(p.day)}`;
}

/**
 * An upload time as the start screen shows it: "18 Dec 2026, 18:36", in Eastern Time on the
 * 24-hour clock (00:00 to 23:59).
 *
 * @param iso - The upload time, ISO 8601 with any offset.
 * @returns The date and time.
 */
export function uploadDateTime(iso: string): string {
  const p = zonedParts(new Date(iso));
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${two(p.hour)}:${two(p.minute)}`;
}

/**
 * How many calendar days ago, in Eastern Time, a route was uploaded: 0 the same day, 1 the day
 * before, however few hours ago that was.
 *
 * @param iso - The upload time, ISO 8601 with any offset.
 * @param now - The current time in milliseconds.
 * @returns The age in days.
 */
export function uploadAgeDays(iso: string, now: number = Date.now()): number {
  const day = (d: Date) => {
    const p = zonedParts(d);
    return Date.UTC(p.year, p.month - 1, p.day);
  };
  return Math.round((day(new Date(now)) - day(new Date(iso))) / 86_400_000);
}
