/**
 * Pure offline NOAA solar ephemeris calculator for sunrise, sunset, and civil twilight.
 * Zero external API calls, zero browser globals, SSR-safe.
 */

import { DEG_TO_RAD, RAD_TO_DEG } from './geo-math';

export interface SolarTimes {
  sunriseHour: number | null;
  sunsetHour: number | null;
  civilDawnHour: number | null;
  civilDuskHour: number | null;
  isDaylight: boolean;
  daylightRemainingMinutes: number;
  nextSunsetDate: Date | null;
  nextSunriseDate: Date | null;
  polarDay: boolean;
  polarNight: boolean;
}

const ZENITH_OFFICIAL_DEG = 90.833;
const ZENITH_CIVIL_DEG = 96.0;

function getDayOfYearUtc(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const current = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.floor((current - start) / 86_400_000);
}

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function normalizeHours(hours: number): number {
  return ((hours % 24) + 24) % 24;
}

function computeSolarEventUtcHour(
  dayOfYear: number,
  lat: number,
  lon: number,
  zenithDeg: number,
  isSunrise: boolean
): { hourUtc: number | null; polarDay: boolean; polarNight: boolean } {
  const lngHour = lon / 15;
  const t = dayOfYear + ((isSunrise ? 6 : 18) - lngHour) / 24;

  const meanAnomaly = 0.9856 * t - 3.289;
  const trueLon = normalizeDeg(
    meanAnomaly +
      1.916 * Math.sin(meanAnomaly * DEG_TO_RAD) +
      0.020 * Math.sin(2 * meanAnomaly * DEG_TO_RAD) +
      282.634
  );

  let rightAsc = normalizeDeg(Math.atan(0.91764 * Math.tan(trueLon * DEG_TO_RAD)) * RAD_TO_DEG);
  const lonQuadrant = Math.floor(trueLon / 90) * 90;
  const raQuadrant = Math.floor(rightAsc / 90) * 90;
  rightAsc = (rightAsc + (lonQuadrant - raQuadrant)) / 15;

  const sinDec = 0.39782 * Math.sin(trueLon * DEG_TO_RAD);
  const cosDec = Math.cos(Math.asin(Math.max(-1, Math.min(1, sinDec))));

  const clampedLat = Math.max(-89.9, Math.min(89.9, lat));
  const cosH =
    (Math.cos(zenithDeg * DEG_TO_RAD) - sinDec * Math.sin(clampedLat * DEG_TO_RAD)) /
    (cosDec * Math.cos(clampedLat * DEG_TO_RAD));

  if (cosH > 1) {
    return { hourUtc: null, polarDay: false, polarNight: true };
  }
  if (cosH < -1) {
    return { hourUtc: null, polarDay: true, polarNight: false };
  }

  let H = Math.acos(cosH) * RAD_TO_DEG;
  H = isSunrise ? 360 - H : H;
  H /= 15;

  const localMeanTime = H + rightAsc - 0.06571 * t - 6.622;
  const hourUtc = normalizeHours(localMeanTime - lngHour);
  return { hourUtc, polarDay: false, polarNight: false };
}

function utcHourToLocalDate(baseDate: Date, utcHour: number): Date {
  const wholeHours = Math.floor(utcHour);
  const fractionalMinutes = (utcHour - wholeHours) * 60;
  const minutes = Math.floor(fractionalMinutes);
  const seconds = Math.round((fractionalMinutes - minutes) * 60);
  return new Date(
    Date.UTC(
      baseDate.getUTCFullYear(),
      baseDate.getUTCMonth(),
      baseDate.getUTCDate(),
      wholeHours,
      minutes,
      seconds
    )
  );
}

/**
 * Computes sunrise, sunset, civil dawn/dusk, daylight state, and remaining daylight minutes
 * for a given latitude/longitude and date using the NOAA solar position approximation.
 * Hours are returned in local clock hours based on `date.getTimezoneOffset()`.
 */
export function computeSolarTimes(
  lat: number,
  lon: number,
  date: Date = new Date()
): SolarTimes {
  const safeLat = Number.isFinite(lat) ? lat : 0;
  const safeLon = Number.isFinite(lon) ? lon : 0;
  const dayOfYear = getDayOfYearUtc(date);
  const tzOffsetHours = -date.getTimezoneOffset() / 60;

  const sunriseRes = computeSolarEventUtcHour(dayOfYear, safeLat, safeLon, ZENITH_OFFICIAL_DEG, true);
  const sunsetRes = computeSolarEventUtcHour(dayOfYear, safeLat, safeLon, ZENITH_OFFICIAL_DEG, false);
  const dawnRes = computeSolarEventUtcHour(dayOfYear, safeLat, safeLon, ZENITH_CIVIL_DEG, true);
  const duskRes = computeSolarEventUtcHour(dayOfYear, safeLat, safeLon, ZENITH_CIVIL_DEG, false);

  const polarDay = sunriseRes.polarDay || sunsetRes.polarDay;
  const polarNight = sunriseRes.polarNight || sunsetRes.polarNight;

  if (polarDay) {
    return {
      sunriseHour: null,
      sunsetHour: null,
      civilDawnHour: null,
      civilDuskHour: null,
      isDaylight: true,
      daylightRemainingMinutes: 24 * 60,
      nextSunsetDate: null,
      nextSunriseDate: null,
      polarDay: true,
      polarNight: false
    };
  }

  if (polarNight) {
    return {
      sunriseHour: null,
      sunsetHour: null,
      civilDawnHour: null,
      civilDuskHour: null,
      isDaylight: false,
      daylightRemainingMinutes: 0,
      nextSunsetDate: null,
      nextSunriseDate: null,
      polarDay: false,
      polarNight: true
    };
  }

  const sunriseHour = sunriseRes.hourUtc !== null ? normalizeHours(sunriseRes.hourUtc + tzOffsetHours) : null;
  const sunsetHour = sunsetRes.hourUtc !== null ? normalizeHours(sunsetRes.hourUtc + tzOffsetHours) : null;
  const civilDawnHour = dawnRes.hourUtc !== null ? normalizeHours(dawnRes.hourUtc + tzOffsetHours) : null;
  const civilDuskHour = duskRes.hourUtc !== null ? normalizeHours(duskRes.hourUtc + tzOffsetHours) : null;

  const sunriseDate = sunriseRes.hourUtc !== null ? utcHourToLocalDate(date, sunriseRes.hourUtc) : null;
  let sunsetDate = sunsetRes.hourUtc !== null ? utcHourToLocalDate(date, sunsetRes.hourUtc) : null;

  // Handle longitudes where UTC sunset falls on the next UTC calendar day relative to sunrise.
  if (sunriseDate && sunsetDate && sunsetDate.getTime() <= sunriseDate.getTime()) {
    sunsetDate = new Date(sunsetDate.getTime() + 86_400_000);
  }

  const nowMs = date.getTime();
  let isDaylight = false;
  let daylightRemainingMinutes = 0;

  if (sunriseDate && sunsetDate) {
    const prevSunsetMs = sunsetDate.getTime() - 86_400_000;
    const prevSunriseMs = sunriseDate.getTime() - 86_400_000;
    if (nowMs >= sunriseDate.getTime() && nowMs < sunsetDate.getTime()) {
      isDaylight = true;
      daylightRemainingMinutes = Math.max(0, Math.round((sunsetDate.getTime() - nowMs) / 60_000));
    } else if (nowMs >= prevSunriseMs && nowMs < prevSunsetMs) {
      isDaylight = true;
      daylightRemainingMinutes = Math.max(0, Math.round((prevSunsetMs - nowMs) / 60_000));
    }
  }

  let nextSunsetDate: Date | null = sunsetDate;
  if (nextSunsetDate && nextSunsetDate.getTime() <= nowMs) {
    nextSunsetDate = new Date(nextSunsetDate.getTime() + 86_400_000);
  }

  let nextSunriseDate: Date | null = sunriseDate;
  if (nextSunriseDate && nextSunriseDate.getTime() <= nowMs) {
    nextSunriseDate = new Date(nextSunriseDate.getTime() + 86_400_000);
  }

  return {
    sunriseHour,
    sunsetHour,
    civilDawnHour,
    civilDuskHour,
    isDaylight,
    daylightRemainingMinutes,
    nextSunsetDate,
    nextSunriseDate,
    polarDay: false,
    polarNight: false
  };
}
