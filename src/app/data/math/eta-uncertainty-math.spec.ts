import { describe, it, expect } from 'vitest';
import {
  computeEtaUncertaintyBand,
  formatCompactEtaDuration,
  formatEtaRange
} from './eta-uncertainty-math';

describe('eta-uncertainty-math', () => {
  it('formats compact durations and ranges cleanly', () => {
    expect(formatCompactEtaDuration(0)).toBe('1m');
    expect(formatCompactEtaDuration(2400)).toBe('40m');
    expect(formatCompactEtaDuration(4200)).toBe('1:10');
    expect(formatEtaRange(4200, 5700)).toBe('1:10–1:35');
  });

  it('returns zero band for zero duration', () => {
    const band = computeEtaUncertaintyBand({
      etaSeconds: 0,
      distanceKm: 10,
      hasEmpiricalData: true
    });
    expect(band.p10Seconds).toBe(0);
    expect(band.p50Seconds).toBe(0);
    expect(band.p90Seconds).toBe(0);
    expect(band.spreadPct).toBe(0);
  });

  it('narrows spread with strong empirical data vs no empirical data', () => {
    const emp = computeEtaUncertaintyBand({
      etaSeconds: 7200,
      distanceKm: 30,
      hasEmpiricalData: true,
      avgSampleCount: 150
    });
    const noEmp = computeEtaUncertaintyBand({
      etaSeconds: 7200,
      distanceKm: 30,
      hasEmpiricalData: false
    });
    expect(emp.p10Seconds).toBeLessThan(emp.p50Seconds);
    expect(emp.p90Seconds).toBeGreaterThan(emp.p50Seconds);
    expect(emp.spreadPct).toBeLessThan(noEmp.spreadPct);
    expect(emp.p90Seconds - emp.p50Seconds).toBeGreaterThan(emp.p50Seconds - emp.p10Seconds);
  });

  it('widens spread for wet conditions, high HAB fraction, and strong headwinds', () => {
    const dryCalm = computeEtaUncertaintyBand({
      etaSeconds: 7200,
      distanceKm: 25,
      hasEmpiricalData: true,
      avgSampleCount: 60
    });
    const nasty = computeEtaUncertaintyBand({
      etaSeconds: 7200,
      distanceKm: 25,
      hasEmpiricalData: true,
      avgSampleCount: 60,
      habFraction: 0.5,
      hasWetConditions: true,
      headwindSpeedKmh: 25
    });
    expect(nasty.spreadPct).toBeGreaterThan(dryCalm.spreadPct);
    expect(nasty.p90Seconds).toBeGreaterThan(dryCalm.p90Seconds);
  });

  it('tightens slightly for high-confidence smart power and widens for low confidence', () => {
    const high = computeEtaUncertaintyBand({
      etaSeconds: 3600,
      distanceKm: 15,
      hasEmpiricalData: true,
      isSmartMode: true,
      smartConfidence: 'high'
    });
    const low = computeEtaUncertaintyBand({
      etaSeconds: 3600,
      distanceKm: 15,
      hasEmpiricalData: true,
      isSmartMode: true,
      smartConfidence: 'low'
    });
    expect(high.spreadPct).toBeLessThan(low.spreadPct);
  });
});
