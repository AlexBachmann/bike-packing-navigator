/**
 * Pure models for 24-hour 15-second rolling GPS telemetry and Smart Power estimation.
 * Zero Angular DI, zero browser globals.
 */

import type { SmartPowerWindowMinutes } from './settings.model';

export const ROLLING_TELEMETRY_RETENTION_MS = 24 * 60 * 60 * 1000;
export const ROLLING_TELEMETRY_SAMPLE_INTERVAL_MS = 15_000;

export interface RollingTelemetryPoint {
  timestamp: number;
  lat: number;
  lon: number;
  gpsEleM: number | null;
  accuracyM: number | null;
  speedKph: number | null;
  headingDeg: number | null;
  routeId: string | null;
  routeKm: number | null;
  routeEleM: number | null;
  offRoute: boolean;
}

export type SmartPowerConfidence = 'high' | 'medium' | 'low' | 'insufficient';

export interface SmartPowerEstimate {
  /** Normalized flat-baseline sustainable wattage (falls back to riderPowerWatts when insufficient). */
  watts: number;
  confidence: SmartPowerConfidence;
  usingFallback: boolean;
  windowMinutes: SmartPowerWindowMinutes;
  /** Valid moving pedaling minutes sampled inside the 30/60 min lookback window. */
  movingMinutesUsed: number;
  /** Total moving riding hours recorded across the rolling 24h window. */
  movingHours24h: number;
  /** Number of macro-intervals used in the recent window estimate. */
  sampleCount: number;
  /** Raw 15s point count currently held in the 24h buffer. */
  pointCount24h: number;
  /** Un-normalized mechanical wattage in the recent window before grade/altitude/heat normalization. */
  rawMechanicalWatts: number | null;
  /** Difference vs earlier 24h baseline (negative = evening fatigue / slowdown). */
  trendDeltaWatts: number | null;
  /** Latest telemetry sample timestamp in Unix ms, or null if buffer is empty. */
  lastPointTimestamp: number | null;
}
