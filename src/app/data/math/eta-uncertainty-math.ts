/**
 * Pure ETA uncertainty-band estimation (P10 fast / P50 expected / P90 slow).
 * Scales spread by empirical sample confidence, terrain variability (mud/HAB/roughness),
 * rain/wind volatility, and total route distance without requiring extra simulations.
 * Zero Angular DI, zero browser globals.
 */

export interface EtaUncertaintyInput {
  etaSeconds: number;
  distanceKm: number;
  hasEmpiricalData: boolean;
  avgSampleCount?: number;
  habFraction?: number;
  hasWetConditions?: boolean;
  headwindSpeedKmh?: number;
  isSmartMode?: boolean;
  smartConfidence?: 'high' | 'medium' | 'low' | 'insufficient';
}

export interface EtaUncertaintyBand {
  p10Seconds: number;
  p50Seconds: number;
  p90Seconds: number;
  spreadPct: number;
  label: string;
}

/** Formats a duration in compact `H:MM` / `Mm` range style for waypoint badges. */
export function formatCompactEtaDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const totalMinutes = Math.round(safe / 60);
  if (totalMinutes < 60) {
    return `${Math.max(1, totalMinutes)}m`;
  }
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

/** Formats an uncertainty band as `1:10–1:35` or `40m–55m`. */
export function formatEtaRange(p10Seconds: number, p90Seconds: number): string {
  return `${formatCompactEtaDuration(p10Seconds)}–${formatCompactEtaDuration(p90Seconds)}`;
}

/**
 * Computes conservative P10 / P50 / P90 ETA bounds around a P50 physics estimate.
 * Uses slight positive skewness on P90 (mechanicals, mud, stops, late-day fade).
 */
export function computeEtaUncertaintyBand(input: EtaUncertaintyInput): EtaUncertaintyBand {
  const p50 = Math.max(0, Math.round(Number.isFinite(input.etaSeconds) ? input.etaSeconds : 0));
  if (p50 <= 0) {
    return { p10Seconds: 0, p50Seconds: 0, p90Seconds: 0, spreadPct: 0, label: '0m' };
  }

  // Base half-width relative error (10–24% depending on empirical coverage)
  let halfSpread = input.hasEmpiricalData ? 0.11 : 0.18;

  if (input.hasEmpiricalData && input.avgSampleCount !== undefined && Number.isFinite(input.avgSampleCount)) {
    if (input.avgSampleCount < 15) halfSpread += 0.05;
    else if (input.avgSampleCount < 40) halfSpread += 0.02;
    else if (input.avgSampleCount >= 120) halfSpread -= 0.015;
  }

  if (input.habFraction !== undefined && Number.isFinite(input.habFraction) && input.habFraction > 0) {
    halfSpread += Math.min(0.10, input.habFraction * 0.18);
  }

  if (input.hasWetConditions) {
    halfSpread += 0.06;
  }

  if (input.headwindSpeedKmh !== undefined && Number.isFinite(input.headwindSpeedKmh)) {
    if (input.headwindSpeedKmh >= 20) halfSpread += 0.04;
    else if (input.headwindSpeedKmh >= 12) halfSpread += 0.02;
  }

  if (input.isSmartMode) {
    if (input.smartConfidence === 'low' || input.smartConfidence === 'insufficient') {
      halfSpread += 0.04;
    } else if (input.smartConfidence === 'high') {
      halfSpread -= 0.015;
    }
  }

  // Long segments allow some error cancellation, but keep sensible minimum floor
  if (Number.isFinite(input.distanceKm) && input.distanceKm >= 80) {
    halfSpread *= 0.90;
  }

  halfSpread = Math.max(0.07, Math.min(0.35, halfSpread));

  // Asymmetric tails: riders more often lose time than crush P50 on dirt/backcountry
  const p10Seconds = Math.max(1, Math.round(p50 * (1 - halfSpread * 0.85)));
  const p90Seconds = Math.max(p10Seconds, Math.round(p50 * (1 + halfSpread * 1.15)));
  const spreadPct = Math.round(halfSpread * 100);

  return {
    p10Seconds,
    p50Seconds: p50,
    p90Seconds,
    spreadPct,
    label: formatEtaRange(p10Seconds, p90Seconds)
  };
}
