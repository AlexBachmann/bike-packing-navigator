import { describe, expect, it } from 'vitest';
import { EmpiricalPhysicsModel, EmpiricalSegmentTuple } from '../models/empirical.model';
import { RollingTelemetryPoint } from '../models/telemetry.model';
import { computePowerNeededForSpeed } from './physics-constants';
import { estimateSmartPower } from './smart-power-math';

const DEG_LAT_PER_KM = 1 / 111.195;

function generatePoints(opts: {
  startMs: number;
  count: number;
  stepSec?: number;
  speedKmh: number;
  grade?: number;
  startEleM?: number;
  startKm?: number;
  accuracyM?: number;
  routeId?: string | null;
}): RollingTelemetryPoint[] {
  const stepSec = opts.stepSec ?? 15;
  const grade = opts.grade ?? 0;
  const startEle = opts.startEleM ?? 1000;
  const startKm = opts.startKm ?? 0;
  const routeId = opts.routeId === undefined ? 'td' : opts.routeId;
  const pts: RollingTelemetryPoint[] = [];

  for (let i = 0; i < opts.count; i++) {
    const elapsedHr = (i * stepSec) / 3600;
    const distKm = opts.speedKmh * elapsedHr;
    const routeKm = startKm + distKm;
    const ele = startEle + distKm * 1000 * grade;
    pts.push({
      timestamp: opts.startMs + i * stepSec * 1000,
      lat: 45.0 + routeKm * DEG_LAT_PER_KM,
      lon: -112.0,
      gpsEleM: ele,
      accuracyM: opts.accuracyM ?? 8,
      speedKph: opts.speedKmh,
      headingDeg: 0,
      routeId,
      routeKm,
      routeEleM: ele,
      offRoute: false
    });
  }
  return pts;
}

describe('smart-power-math', () => {
  it('falls back cleanly when fewer than 5 moving minutes are available', () => {
    const now = 1_780_000_000_000;
    const pts = generatePoints({
      startMs: now - 3 * 60_000,
      count: 10,
      speedKmh: 18
    });

    const est = estimateSmartPower({
      points: pts,
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 155,
      totalSystemMassKg: 90
    });

    expect(est.usingFallback).toBe(true);
    expect(est.confidence).toBe('insufficient');
    expect(est.watts).toBe(155);
  });

  it('recovers flat baseline watts accurately from 15s tracking points', () => {
    const now = 1_780_000_000_000;
    const speedKmh = 20.0;
    const massKg = 92;
    const crr = 0.0055; // asphalt + grade1
    const expectedWatts = Math.round(
      computePowerNeededForSpeed(speedKmh, 0, crr, massKg, undefined, undefined, undefined, 0, 1000)
    );

    const pts = generatePoints({
      startMs: now - 40 * 60_000,
      count: 161, // 40 min at 15s intervals
      speedKmh,
      grade: 0,
      startEleM: 1000
    });

    const est = estimateSmartPower({
      points: pts,
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: massKg,
      activeRouteId: 'td',
      getSurfaceAtKm: () => ({ roadClass: 'secondary', surface: 'asphalt', tracktype: 'grade1' })
    });

    expect(est.usingFallback).toBe(false);
    expect(est.confidence).toBe('high');
    expect(est.movingMinutesUsed).toBeGreaterThanOrEqual(38);
    expect(Math.abs(est.watts - expectedWatts)).toBeLessThanOrEqual(3);
  });

  it('normalizes steep climbs by effortByGrade so climb surge is not double-counted', () => {
    const now = 1_780_000_000_000;
    const grade = 0.07; // 7% climb
    const speedKmh = 9.0;
    const massKg = 95;
    const effortMult = 1.4;
    const model: EmpiricalPhysicsModel = {
      version: 1,
      sampleRiders: 1000,
      yearsCovered: [2016, 2026],
      effortByGrade: [
        { gradePct: 0, powerMultiplier: 1.0, sampleCount: 500 },
        { gradePct: 7, powerMultiplier: effortMult, sampleCount: 500 }
      ],
      fatigueByDay: [{ day: 1, powerMultiplier: 1.0, iqr: [0.9, 1.1] }],
      altitudeFactor: [{ elevationM: 1500, freshMultiplier: 1.0, acclimatizedMultiplier: 1.0 }],
      nightMultiplier: { paved: 0.95, gravel: 0.9, roughSingletrack: 0.8, steepDescent: 0.9 }
    };

    const mechWatts = computePowerNeededForSpeed(
      speedKmh,
      grade,
      0.0123, // gravel * grade2
      massKg,
      undefined,
      undefined,
      undefined,
      0,
      1200
    );
    const expectedFlatBase = Math.round(mechWatts / effortMult);

    const pts = generatePoints({
      startMs: now - 35 * 60_000,
      count: 141,
      speedKmh,
      grade,
      startEleM: 1050
    });

    const est = estimateSmartPower({
      points: pts,
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: massKg,
      activeRouteId: 'td',
      empiricalModel: model,
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' })
    });

    expect(est.usingFallback).toBe(false);
    expect(est.rawMechanicalWatts!).toBeGreaterThan(expectedFlatBase + 30);
    expect(Math.abs(est.watts - expectedFlatBase)).toBeLessThanOrEqual(5);
  });

  it('excludes stopped breaks and steep descents, and incorporates empirical Crr & headwinds', () => {
    const now = 1_780_000_000_000;
    // 25 min pedaling on rough empSeg (Crr 0.045) in 3 m/s headwind, followed by 15 min cafe stop + 10 min descent
    const pedalingPts = generatePoints({
      startMs: now - 50 * 60_000,
      count: 101,
      speedKmh: 10.5,
      grade: 0.01,
      startEleM: 1400,
      startKm: 0
    });

    const lastPedal = pedalingPts[pedalingPts.length - 1];
    // 15 min stationary cafe stop (same lat/lon)
    const stopPts: RollingTelemetryPoint[] = [];
    for (let i = 1; i <= 60; i++) {
      stopPts.push({
        ...lastPedal,
        timestamp: lastPedal.timestamp + i * 15_000,
        speedKph: 0
      });
    }

    const afterStop = stopPts[stopPts.length - 1];
    // 10 min steep descent (-6% grade) at 32 km/h - should be excluded from pedaling power
    const descentPts = generatePoints({
      startMs: afterStop.timestamp + 15_000,
      count: 40,
      speedKmh: 32,
      grade: -0.06,
      startEleM: afterStop.routeEleM!,
      startKm: afterStop.routeKm!
    });

    const empSegments: EmpiricalSegmentTuple[] = [
      [0, 10, 0.045, 1.0, 0.0, 0.0, null, null, 0.1, null, 80]
    ];

    const expectedPedalWatts = Math.round(
      computePowerNeededForSpeed(10.5, 0.01, 0.045, 90, undefined, undefined, undefined, 3.0, 1420)
    );

    const est = estimateSmartPower({
      points: [...pedalingPts, ...stopPts, ...descentPts],
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: 90,
      activeRouteId: 'td',
      empiricalSegments: empSegments,
      getWeatherAtKmAndTimestamp: () => ({ headwindMs: 3.0 })
    });

    expect(est.usingFallback).toBe(false);
    // Cafestop & fast descent must not pull watts down!
    expect(Math.abs(est.watts - expectedPedalWatts)).toBeLessThanOrEqual(6);
  });

  it('detects evening fatigue trend comparing last 30m against earlier 24h riding', () => {
    const now = 1_780_000_000_000;
    // 5 hours earlier: 18 km/h (stronger power)
    const morningPts = generatePoints({
      startMs: now - 6 * 3600_000,
      count: 180, // 45 min
      speedKmh: 19.0,
      grade: 0,
      startKm: 0
    });
    // Last 35 min: 13.5 km/h (fatigued)
    const eveningPts = generatePoints({
      startMs: now - 35 * 60_000,
      count: 141,
      speedKmh: 13.5,
      grade: 0,
      startKm: 50
    });

    const est = estimateSmartPower({
      points: [...morningPts, ...eveningPts],
      nowMs: now,
      windowMinutes: 30,
      fallbackPowerWatts: 150,
      totalSystemMassKg: 90,
      activeRouteId: 'td',
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' })
    });

    expect(est.usingFallback).toBe(false);
    expect(est.trendDeltaWatts).not.toBeNull();
    expect(est.trendDeltaWatts!).toBeLessThan(-20);
  });

  it('uses route-progress getRideDayAtKm so acclimatized high-altitude climbs avoid +37% drift', () => {
    const now = 1_780_000_000_000;
    const grade = 0.04;
    const speedKmh = 12.0;
    const massKg = 90;
    const eleM = 3000;
    const effortMult = 1.15;
    const acclMult = 0.91;
    const model: EmpiricalPhysicsModel = {
      version: 1,
      sampleRiders: 500,
      yearsCovered: [2016, 2026],
      effortByGrade: [
        { gradePct: 0, powerMultiplier: 1.0, sampleCount: 100 },
        { gradePct: 4, powerMultiplier: effortMult, sampleCount: 100 }
      ],
      fatigueByDay: [{ day: 1, powerMultiplier: 1.0, iqr: [0.9, 1.1] }],
      altitudeFactor: [
        { elevationM: 1500, freshMultiplier: 1.0, acclimatizedMultiplier: 1.0 },
        { elevationM: 3000, freshMultiplier: 0.688, acclimatizedMultiplier: acclMult }
      ],
      nightMultiplier: { paved: 0.95, gravel: 0.9, roughSingletrack: 0.85, steepDescent: 0.8 }
    };

    const mechWatts = computePowerNeededForSpeed(
      speedKmh,
      grade,
      0.0123,
      massKg,
      undefined,
      undefined,
      undefined,
      0,
      eleM
    );
    const expectedBase = Math.round(mechWatts / (effortMult * acclMult));
    const pts = generatePoints({
      startMs: now - 35 * 60_000,
      count: 141,
      speedKmh,
      grade,
      startEleM: 2900,
      startKm: 3000
    });

    const estAccl = estimateSmartPower({
      points: pts,
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: massKg,
      activeRouteId: 'td',
      empiricalModel: model,
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' }),
      getRideDayAtKm: () => 12
    });

    expect(estAccl.usingFallback).toBe(false);
    expect(Math.abs(estAccl.watts - expectedBase)).toBeLessThanOrEqual(4);
  });

  it('weights climbing intervals higher than windy flat intervals when blending estimate', () => {
    const now = 1_780_000_000_000;
    // Place climb FIRST (older) and windy flat SECOND (newer) so climb only wins if terrain weighting beats recency
    const climbPts = generatePoints({
      startMs: now - 30 * 60_000,
      count: 61,
      speedKmh: 10.5,
      grade: 0.05,
      startEleM: 1200,
      startKm: 0
    });
    const lastClimb = climbPts[climbPts.length - 1];
    const flatWindy = generatePoints({
      startMs: lastClimb.timestamp + 15_000,
      count: 60,
      speedKmh: 16.0,
      grade: 0,
      startEleM: lastClimb.routeEleM!,
      startKm: lastClimb.routeKm!
    });

    const climbWatts = computePowerNeededForSpeed(10.5, 0.05, 0.0123, 90, undefined, undefined, undefined, 0, 1270);
    const flatWatts = computePowerNeededForSpeed(16.0, 0, 0.0123, 90, undefined, undefined, undefined, 6.0, lastClimb.routeEleM!);
    const climbBoundaryKm = lastClimb.routeKm!;

    const est = estimateSmartPower({
      points: [...climbPts, ...flatWindy],
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: 90,
      activeRouteId: 'td',
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' }),
      getWeatherAtKmAndTimestamp: (km) => (km >= climbBoundaryKm ? { headwindMs: 6.0 } : { headwindMs: 0 })
    });

    // Compare against the exact same geometry with calm flat (no headwind penalty):
    const estCalm = estimateSmartPower({
      points: [...climbPts, ...flatWindy],
      nowMs: now,
      windowMinutes: 60,
      fallbackPowerWatts: 150,
      totalSystemMassKg: 90,
      activeRouteId: 'td',
      getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' }),
      getWeatherAtKmAndTimestamp: () => ({ headwindMs: 0 })
    });

    expect(est.usingFallback).toBe(false);
    expect(est.watts).not.toBe(estCalm.watts);
    expect(Math.abs(est.watts - climbWatts)).toBeLessThan(Math.abs(est.watts - flatWatts) * 1.1);
  });
});
