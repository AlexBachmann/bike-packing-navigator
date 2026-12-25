/**
 * Canonical unit conversion constants and duration formatting helpers.
 * Pure, framework-free, SSR-safe.
 */

export const KM_PER_MILE = 1.609344;
export const METERS_PER_MILE = 1609.344;
export const MILES_PER_KM = 1 / 1.609344;
export const FEET_PER_METER = 3.28084;
export const LBS_PER_KG = 2.20462;

/**
 * Formats a duration in seconds as a human-readable string (e.g. "0m", "30m", "4h 05m", "1d 2h").
 * Rounds to total minutes first so rollover values like "1h 60m" can never occur.
 */
export function formatDurationSeconds(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMinutes = Math.round(safeSeconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  if (h < 24) return `${h}h ${m.toString().padStart(2, '0')}m`;
  const days = Math.floor(h / 24);
  const remHours = h % 24;
  return `${days}d ${remHours}h`;
}

/**
 * Formats a duration in hours as a human-readable string (e.g. "0m", "30m", "4h 15m", "1d 2h").
 * Rounds to total minutes first so rollover values like "1h 60m" can never occur.
 */
export function formatDurationHours(hours: number): string {
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : 0;
  const totalMinutes = Math.round(safeHours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  if (h < 24) return `${h}h ${m.toString().padStart(2, '0')}m`;
  const days = Math.floor(h / 24);
  const remHours = h % 24;
  return `${days}d ${remHours}h`;
}
