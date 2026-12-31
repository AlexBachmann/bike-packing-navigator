import { describe, it, expect } from 'vitest';
import { updatePersonalCalibration } from './personal-calibration-math';
import { DEFAULT_PERSONAL_CALIBRATION } from '../models/settings.model';
import type { RollingTelemetryPoint } from '../models/telemetry.model';

function buildTrackPoints(
  count: number,
  stepSec: number,
  speedKmh: number,
  grade: number,
  baseLat = 50.0,
  baseLon = -115.0,
  baseEleM = 1200
): RollingTelemetryPoint[] {
  const pts: RollingTelemetryPoint[] = [];
  const startMs = Date.now() - count * stepSec * 1000;
  const stepDistM = (speedKmh / 3.6) * stepSec;
  const dLatPerM = 1 / 111_320;
  for (let i = 0; i < count; i++) {
    const distM = i * stepDistM;
    pts.push({
      timestamp: startMs + i * stepSec * 1000,
      lat: baseLat + distM * dLatPerM,
      lon: baseLon,
      accuracyM: 5,
      speedKph: speedKmh,
      headingDeg: 0,
      gpsEleM: baseEleM + distM * grade,
      routeId: 'test-route',
      routeKm: distM / 1000,
      routeEleM: baseEleM + distM * grade,
      offRoute: false
    });
  }
  return pts;
}

describe('personal-calibration-math', () => {
  it('returns profile unchanged when fewer than 8 points are supplied', () => {
    const pts = buildTrackPoints(5, 15, 22, 0);
    const out = updatePersonalCalibration({
      current: { ...DEFAULT_PERSONAL_CALIBRATION },
      points: pts,
      referencePowerWatts: 150,
      totalSystemMassKg: 90,
      hikeBikeBaseSpeedKmh: 4.0
    });
    expect(out.cdaM2).toBe(DEFAULT_PERSONAL_CALIBRATION.cdaM2);
    expect(out.descentSkillFactor).toBe(1.0);
    expect(out.hikeSpeedFactor).toBe(1.0);
    expect(out.cdaSamples).toBe(0);
  });

  it('lowers CdA slightly when rider consistently travels faster than default on calm flats', () => {
    // At 150W on flat gravel (Crr=0.0123) 90kg, ~29 km/h implies much lower CdA than 0.48
    const pts = buildTrackPoints(20, 15, 28, 0);
    const out = updatePersonalCalibration({
      current: { ...DEFAULT_PERSONAL_CALIBRATION },
      points: pts,
      referencePowerWatts: 150,
      totalSystemMassKg: 90,
      hikeBikeBaseSpeedKmh: 4.0,
      activeRouteId: 'test-route',
      getSurfaceAtKm: () => ({ roadClass: 'secondary', surface: 'asphalt', tracktype: 'grade1' })
    });
    expect(out.cdaSamples).toBeGreaterThanOrEqual(3);
    expect(out.cdaM2).toBeLessThan(DEFAULT_PERSONAL_CALIBRATION.cdaM2);
    expect(out.cdaM2).toBeGreaterThanOrEqual(0.32);
    expect(out.updatedAtMs).not.toBeNull();
  });

  it('raises descentSkillFactor conservatively when descending faster than default gravel cap', () => {
    const pts = buildTrackPoints(20, 15, 52, -0.08);
    const out = updatePersonalCalibration({
      current: { ...DEFAULT_PERSONAL_CALIBRATION },
      points: pts,
      referencePowerWatts: 100,
      totalSystemMassKg: 90,
      hikeBikeBaseSpeedKmh: 4.0,
      activeRouteId: 'test-route',
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' })
    });
    expect(out.descentSamples).toBeGreaterThanOrEqual(3);
    expect(out.descentSkillFactor).toBeGreaterThan(1.0);
    expect(out.descentSkillFactor).toBeLessThanOrEqual(1.3);
  });

  it('raises hikeSpeedFactor conservatively on steep hike-a-bike pitches', () => {
    // Base hike at 16% grade on grade3 is ~ 4.0 * (1/1.48) * 0.90 = 2.43 km/h; rider walks at 3.2 km/h
    const pts = buildTrackPoints(24, 15, 3.2, 0.16);
    const out = updatePersonalCalibration({
      current: { ...DEFAULT_PERSONAL_CALIBRATION },
      points: pts,
      referencePowerWatts: 100,
      totalSystemMassKg: 90,
      hikeBikeBaseSpeedKmh: 4.0,
      activeRouteId: 'test-route',
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'dirt', tracktype: 'grade3' })
    });
    expect(out.hikeSamples).toBeGreaterThanOrEqual(3);
    expect(out.hikeSpeedFactor).toBeGreaterThan(1.0);
    expect(out.hikeSpeedFactor).toBeLessThanOrEqual(1.35);
  });
});
