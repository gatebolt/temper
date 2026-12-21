// When a usage-limit pause ends. The agent may give its reset as a clock time ("3pm", "3:30pm", "15:00", each maybe
// with a time zone in brackets); that is the next such instant. Any other reset, a dated one included, rechecks after
// a fixed wait, so a pause always ends, and one already past holds nothing.
import { MINUTE_MS } from '../time-cost.ts';

export const RECHECK_MS = 30 * MINUTE_MS;
const INSTANT = /^\d{4}-\d{2}-\d{2}T/;
export const isInstant = (until: string) => INSTANT.test(until);

// hours, optional :minutes, optional am|pm, optional (Zone/Name).
const CLOCK = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?$/i;

// The zone's wall clock minus UTC at instant t, in ms. An unknown zone throws.
function zoneOffset(t: number, zone: string | undefined): number {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const parts = format.formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return wall - Math.floor(t / 1000) * 1000;
}

// The hour of the day (0–23) the words name, or null.
function hourOf(hours: number, half: string | undefined, colon: boolean): number | null {
  if (!half) return colon && hours <= 23 ? hours : null;
  if (hours < 1 || hours > 12) return null;
  return (hours % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
}

// The instant a wall-clock time on a day falls at in the zone.
function instantOf(day: { y: number; m: number; d: number }, hour: number, minute: number, zone: string | undefined) {
  const wall = Date.UTC(day.y, day.m, day.d, hour, minute);
  return wall - zoneOffset(wall - zoneOffset(wall, zone), zone);
}

// The next instant after `now` that the clock-time words name, as ISO, or undefined when they name none.
export function clockReset(words: string, now: number): string | undefined {
  const m = CLOCK.exec(words.trim());
  if (!m) return undefined;
  const hour = hourOf(Number(m[1]), m[3], m[2] !== undefined);
  const minute = Number(m[2] ?? 0);
  if (hour === null || minute > 59) return undefined;
  const zone = m[4]?.trim();
  try {
    const today = new Date(now + zoneOffset(now, zone));
    for (let ahead = 0; ahead <= 2; ahead++) {
      const day = { y: today.getUTCFullYear(), m: today.getUTCMonth(), d: today.getUTCDate() + ahead };
      const at = instantOf(day, hour, minute, zone);
      if (at > now) return new Date(at).toISOString();
    }
  } catch {
    // An unknown time zone: the words name no instant we can trust.
  }
  return undefined;
}

// The pause's end in ms: the reset instant when it is still to come, the recheck when the reset is words, null when
// it is past.
export function pauseEnd(until: string, now: number): number | null {
  const at = isInstant(until) ? Date.parse(until) : NaN;
  if (!Number.isFinite(at)) return now + RECHECK_MS;
  return at > now ? at : null;
}
