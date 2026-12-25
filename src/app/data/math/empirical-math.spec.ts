import { describe, it, expect } from 'vitest';
import {
  computeCohortPercentile,
  estimateCohortArrivalWindow,
  getEmpiricalSegmentWithCursor,
  getNightSpeedMultiplier,
  interpolateAltitudeMultiplier,
  interpolateEffortMultiplier,
  interpolateFatigueMultiplier,
  interpolateGhostAtElapsed,
  unpackEmpiricalSegment
} from './empirical-math';
import {
  CohortArchetype,
  EmpiricalCohortsFile,
  EmpiricalPhysicsModel,
  EmpiricalSegmentTuple,
  GhostTrackFile
} from '../models/empirical.model';

const SAMPLE_MODEL: EmpiricalPhysicsModel = {
  version: 1,
  sampleRiders: 1200,
  yearsCovered: [2016, 2026],
  effortByGrade: [
    { gradePct: -5, powerMultiplier: 0.4, sampleCount: 500 },
    { gradePct: 0, powerMultiplier: 1.0, sampleCount: 1000 },
    { gradePct: 5, powerMultiplier: 1.2, sampleCount: 600 },
    { gradePct: 10, powerMultiplier: 1.35, sampleCount: 300 }
  ],
  fatigueByDay: [
    { day: 1, powerMultiplier: 1.0, iqr: [0.9, 1.1] },
    { day: 5, powerMultiplier: 0.9, iqr: [0.8, 1.0] },
    { day: 15, powerMultiplier: 0.82, iqr: [0.72, 0.92] }
  ],
  altitudeFactor: [
    { elevationM: 1500, freshMultiplier: 1.0, acclimatizedMultiplier: 1.0 },
    { elevationM: 3500, freshMultiplier: 0.8, acclimatizedMultiplier: 0.92 }
  ],
  nightMultiplier: {
    paved: 0.95,
    gravel: 0.9,
    roughSingletrack: 0.82,
    steepDescent: 0.78
  }
};

describe('empirical-math', () => {
  it('interpolates effortByGrade smoothly and defaults to 1.0 when missing', () => {
    expect(interpolateEffortMultiplier(null, 5)).toBe(1.0);
    expect(interpolateEffortMultiplier(SAMPLE_MODEL, 0)).toBeCloseTo(1.0, 4);
    expect(interpolateEffortMultiplier(SAMPLE_MODEL, 2.5)).toBeCloseTo(1.1, 4);
    expect(interpolateEffortMultiplier(SAMPLE_MODEL, -5)).toBeCloseTo(0.4, 4);
    expect(interpolateEffortMultiplier(SAMPLE_MODEL, 15)).toBeCloseTo(1.35, 4);
  });

  it('interpolates fatigue and altitude multipliers', () => {
    expect(interpolateFatigueMultiplier(SAMPLE_MODEL, 0, 14)).toBeCloseTo(1.0, 3);
    expect(interpolateFatigueMultiplier(SAMPLE_MODEL, 56, 14)).toBeCloseTo(0.9, 3);

    const freshHigh = interpolateAltitudeMultiplier(SAMPLE_MODEL, 3500, 1);
    const acclHigh = interpolateAltitudeMultiplier(SAMPLE_MODEL, 3500, 12);
    expect(freshHigh).toBeCloseTo(0.8, 3);
    expect(acclHigh).toBeCloseTo(0.92, 3);
    expect(acclHigh).toBeGreaterThan(freshHigh);
  });

  it('returns terrain-specific night multipliers', () => {
    expect(getNightSpeedMultiplier(SAMPLE_MODEL, -0.06, 0.015, 'track')).toBe(0.78);
    expect(getNightSpeedMultiplier(SAMPLE_MODEL, 0.0, 0.006, 'secondary')).toBe(0.95);
    expect(getNightSpeedMultiplier(SAMPLE_MODEL, 0.01, 0.018, 'track')).toBe(0.9);
    expect(getNightSpeedMultiplier(SAMPLE_MODEL, 0.02, 0.032, 'path')).toBe(0.82);
  });

  it('supports O(1) empirical segment cursor lookups and unpacking', () => {
    const segs: EmpiricalSegmentTuple[] = [
      [0, 1, 0.012, 1.0, 0.0, 0.0, null, null, 0.05, 1.0, 100],
      [1, 2, 0.045, 0.55, 0.85, 0.75, 3.2, null, 0.35, null, 80],
      [2, 3, 0.018, 0.95, 0.05, 0.0, null, 38.0, 0.12, null, 95]
    ];
    const r0 = getEmpiricalSegmentWithCursor(segs, 0.5, 0);
    expect(r0.nextIdx).toBe(0);
    const r1 = getEmpiricalSegmentWithCursor(segs, 1.4, r0.nextIdx);
    expect(r1.nextIdx).toBe(1);
    const view = unpackEmpiricalSegment(r1.segment!);
    expect(view.empiricalCrr).toBe(0.045);
    expect(view.habProbAll).toBe(0.85);
    expect(view.habFloorKmh).toBe(3.2);
    const rBack = getEmpiricalSegmentWithCursor(segs, 0.2, 2);
    expect(rBack.nextIdx).toBe(0);
  });

  it('interpolates ghost positions and stopped state by elapsed seconds', () => {
    const ghost: GhostTrackFile = {
      id: 'test-ghost',
      label: 'Test Ghost',
      samples: [
        [0, 0, 0],
        [3600, 20, 0],
        [7200, 20, 1],
        [10800, 35, 0]
      ]
    };
    expect(interpolateGhostAtElapsed(ghost, 1800)).toEqual({ routeKm: 10, stopped: false });
    expect(interpolateGhostAtElapsed(ghost, 5400)).toEqual({ routeKm: 20, stopped: false });
    expect(interpolateGhostAtElapsed(ghost, 9000)).toEqual({ routeKm: 27.5, stopped: false });
    expect(interpolateGhostAtElapsed(ghost, 12000)).toEqual({ routeKm: 35, stopped: false });
  });

  it('computes cohort arrival windows and checkpoint percentiles', () => {
    const cohort: CohortArchetype = {
      id: 'finish-17-21d',
      label: '17-21 Days',
      riderCount: 40,
      finishHoursP10: 410,
      finishHoursP50: 456,
      finishHoursP90: 498,
      runPctP50: 65,
      dailyKmP25: 200,
      dailyKmP50: 225,
      dailyKmP75: 250,
      sleepHoursPerDayP50: 8.4,
      progressCurve: [
        [0, 0, 0, 0],
        [100, 7, 9, 12],
        [200, 15, 19, 25]
      ],
      typicalDayEnds: []
    };
    const win = estimateCohortArrivalWindow(cohort, 50, 150, 1.0);
    expect(win).not.toBeNull();
    expect(win!.p50Hours).toBeCloseTo(9.5, 2);

    const cohortsFile: EmpiricalCohortsFile = {
      checkpoints: [
        { name: 'Whitefish', routeKm: 400, p10Hours: 30, p50Hours: 45, p90Hours: 65 }
      ],
      archetypes: [cohort]
    };
    expect(computeCohortPercentile(cohortsFile, 410, 45)).toBe(50);
    expect(computeCohortPercentile(cohortsFile, 410, 30)).toBe(10);
    expect(computeCohortPercentile(cohortsFile, 410, 65)).toBe(90);
    expect(computeCohortPercentile(cohortsFile, 900, 45)).toBeNull();
  });
});
