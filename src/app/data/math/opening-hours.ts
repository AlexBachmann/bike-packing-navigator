/**
 * Pure parser and evaluator for Google Places weekday `opening_hours` strings
 * and `business_status` flags at a predicted rider arrival time.
 * Zero browser globals, zero framework dependencies.
 */

export type PlaceOpenStatusKind =
  | 'open'
  | 'closing_soon'
  | 'closed'
  | 'closed_temporarily'
  | 'closed_permanently'
  | 'unknown';

export interface PlaceOpenStatus {
  status: PlaceOpenStatusKind;
  label: string;
  closesAt?: string;
  opensAt?: string;
  todayHours?: string;
}

export interface PlaceOpeningHoursInput {
  business_status?: string;
  opening_hours?: string[];
}

interface ParsedRange {
  openMin: number;
  closeMin: number; // may exceed 1440 for overnight ranges
  openLabel: string;
  closeLabel: string;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
] as const;

const CLOSING_SOON_THRESHOLD_MIN = 60;

function parseTimeToken(raw: string): number | null {
  const cleaned = raw
    .replace(/\u202f|\u00a0/g, ' ')
    .trim()
    .toUpperCase();

  const match12 = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/);
  if (match12) {
    let hours = parseInt(match12[1], 10);
    const minutes = match12[2] ? parseInt(match12[2], 10) : 0;
    if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) return null;
    if (match12[3] === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
    return hours * 60 + minutes;
  }

  const match24 = cleaned.match(/^(\d{1,2}):(\d{2})$/);
  if (match24) {
    const hours = parseInt(match24[1], 10);
    const minutes = parseInt(match24[2], 10);
    if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
  }

  return null;
}

function parseDayLine(line: string): { dayIndex: number; hoursText: string } | null {
  const colonIdx = line.indexOf(':');
  if (colonIdx <= 0) return null;
  const dayPart = line.slice(0, colonIdx).trim().toLowerCase();
  const hoursText = line.slice(colonIdx + 1).trim();
  const dayIndex = WEEKDAY_NAMES.findIndex((d) => d.toLowerCase() === dayPart);
  if (dayIndex < 0) return null;
  return { dayIndex, hoursText };
}

function parseRanges(hoursText: string): ParsedRange[] {
  const normalized = hoursText.replace(/\u202f|\u00a0/g, ' ').trim();
  if (!normalized || /^closed$/i.test(normalized)) {
    return [];
  }
  if (/open 24 hours/i.test(normalized)) {
    return [{ openMin: 0, closeMin: 1440, openLabel: '12:00 AM', closeLabel: '12:00 AM' }];
  }

  const segments = normalized.split(',').map((s) => s.trim()).filter(Boolean);
  const ranges: ParsedRange[] = [];

  for (const segment of segments) {
    const parts = segment.split(/\s*[\u2013\u2014-]\s*/);
    if (parts.length !== 2) continue;

    let openRaw = parts[0].trim();
    const closeRaw = parts[1].trim();

    // Google Places occasionally omits AM/PM on the start time (e.g. "11:00 – 5:00 PM").
    if (!/(AM|PM)$/i.test(openRaw) && /(AM|PM)$/i.test(closeRaw)) {
      const meridiem = closeRaw.match(/(AM|PM)$/i)?.[1] ?? '';
      openRaw = `${openRaw} ${meridiem}`;
    }

    const openMin = parseTimeToken(openRaw);
    const closeMin = parseTimeToken(closeRaw);
    if (openMin === null || closeMin === null) continue;

    const adjustedClose = closeMin <= openMin ? closeMin + 1440 : closeMin;
    ranges.push({
      openMin,
      closeMin: adjustedClose,
      openLabel: openRaw,
      closeLabel: closeRaw
    });
  }

  return ranges;
}

/**
 * Evaluates whether a place is open, closing soon, closed, or temporarily/permanently closed
 * at the supplied `arrivalDate`.
 */
export function evaluatePlaceOpenStatus(
  place: PlaceOpeningHoursInput,
  arrivalDate: Date
): PlaceOpenStatus {
  const bizStatus = (place.business_status || '').toUpperCase();
  if (bizStatus === 'CLOSED_TEMPORARILY') {
    return { status: 'closed_temporarily', label: 'Temp. closed' };
  }
  if (bizStatus === 'CLOSED_PERMANENTLY') {
    return { status: 'closed_permanently', label: 'Perm. closed' };
  }

  const lines = place.opening_hours;
  if (!Array.isArray(lines) || lines.length === 0) {
    return { status: 'unknown', label: 'Hours unknown' };
  }

  const byDay = new Map<number, { hoursText: string; ranges: ParsedRange[] }>();
  for (const line of lines) {
    const parsed = parseDayLine(line);
    if (!parsed) continue;
    byDay.set(parsed.dayIndex, {
      hoursText: parsed.hoursText,
      ranges: parseRanges(parsed.hoursText)
    });
  }

  if (byDay.size === 0) {
    return { status: 'unknown', label: 'Hours unknown' };
  }

  const dayIdx = arrivalDate.getDay();
  const prevDayIdx = (dayIdx + 6) % 7;
  const currentMin = arrivalDate.getHours() * 60 + arrivalDate.getMinutes();

  const todayEntry = byDay.get(dayIdx);
  const todayHours = todayEntry?.hoursText;

  // 1. Check overnight carry-over from previous day (e.g. Friday 6 PM – 2 AM checked Saturday 1 AM).
  const prevEntry = byDay.get(prevDayIdx);
  if (prevEntry) {
    for (const r of prevEntry.ranges) {
      if (r.closeMin > 1440) {
        const carriedClose = r.closeMin - 1440;
        if (currentMin < carriedClose) {
          const remaining = carriedClose - currentMin;
          if (remaining <= CLOSING_SOON_THRESHOLD_MIN) {
            return {
              status: 'closing_soon',
              label: `Closes at ${r.closeLabel}`,
              closesAt: r.closeLabel,
              todayHours
            };
          }
          return {
            status: 'open',
            label: `Open until ${r.closeLabel}`,
            closesAt: r.closeLabel,
            todayHours
          };
        }
      }
    }
  }

  // 2. Check today's ranges.
  const todayRanges = todayEntry?.ranges ?? [];
  for (const r of todayRanges) {
    if (r.openMin === 0 && r.closeMin === 1440) {
      return { status: 'open', label: 'Open 24 hours', todayHours };
    }
    if (currentMin >= r.openMin && currentMin < r.closeMin) {
      const remaining = r.closeMin - currentMin;
      if (remaining <= CLOSING_SOON_THRESHOLD_MIN) {
        return {
          status: 'closing_soon',
          label: `Closes at ${r.closeLabel}`,
          closesAt: r.closeLabel,
          todayHours
        };
      }
      return {
        status: 'open',
        label: `Open until ${r.closeLabel}`,
        closesAt: r.closeLabel,
        todayHours
      };
    }
  }

  // 3. Find next opening time today.
  const nextToday = todayRanges
    .filter((r) => r.openMin > currentMin)
    .sort((a, b) => a.openMin - b.openMin)[0];
  if (nextToday) {
    return {
      status: 'closed',
      label: `Closed · Opens ${nextToday.openLabel}`,
      opensAt: nextToday.openLabel,
      todayHours
    };
  }

  // 4. Find next opening day within the week.
  for (let offset = 1; offset <= 7; offset++) {
    const checkDay = (dayIdx + offset) % 7;
    const entry = byDay.get(checkDay);
    if (entry && entry.ranges.length > 0) {
      const first = [...entry.ranges].sort((a, b) => a.openMin - b.openMin)[0];
      const dayShort = WEEKDAY_NAMES[checkDay].slice(0, 3);
      return {
        status: 'closed',
        label: `Closed · Opens ${dayShort} ${first.openLabel}`,
        opensAt: `${dayShort} ${first.openLabel}`,
        todayHours
      };
    }
  }

  return { status: 'closed', label: 'Closed', todayHours };
}
