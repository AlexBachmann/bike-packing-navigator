/**
 * Pure, framework-free empirical lookup and interpolation helpers.
 * Safe for SSR, Web Workers, and Vitest.
 */

import {
  CohortArchetype,
  EmpiricalCohortsFile,
  EmpiricalPhysicsModel,
  EmpiricalSegmentTuple,
  EmpiricalSegmentView,
  GhostTrackFile
} from '../models/empirical.model';

function linearInterpolate(
  points: ReadonlyArray<{ x: number; y: number }>,
  x: number,
  fallback: number
): number {
  if (!points.length) return fallback;
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;

  let lo = 0;
  let hi = points.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const idx = Math.max(0, Math.min(points.length - 2, hi));
  const p0 = points[idx];
  const p1 = points[idx + 1];
  const dx = p1.x - p0.x;
  if (dx <= 1e-9) return p0.y;
  const t = (x - p0.x) / dx;
  return p0.y + t * (p1.y - p0.y);
}

/** Returns sustainable power multiplier vs. flat baseline for a signed grade percentage. */
export function interpolateEffortMultiplier(
  model: EmpiricalPhysicsModel | null | undefined,
  gradePct: number
): number {
  if (!model?.effortByGrade?.length || !Number.isFinite(gradePct)) return 1.0;
  const pts = model.effortByGrade.map((p) => ({ x: p.gradePct, y: p.powerMultiplier }));
  return Math.max(0.1, Math.min(1.5, linearInterpolate(pts, gradePct, 1.0)));
}

/** Returns empirical multi-day fatigue power multiplier from cumulative moving hours. */
export function interpolateFatigueMultiplier(
  model: EmpiricalPhysicsModel | null | undefined,
  cumulativeMovingHours: number,
  ridingHoursPerDay: number = 14
): number {
  if (!model?.fatigueByDay?.length || !Number.isFinite(cumulativeMovingHours)) return 1.0;
  const effHoursPerDay = Math.max(4, ridingHoursPerDay);
  const rideDay = 1 + Math.max(0, cumulativeMovingHours) / effHoursPerDay;
  const pts = model.fatigueByDay.map((p) => ({ x: p.day, y: p.powerMultiplier }));
  return Math.max(0.55, Math.min(1.15, linearInterpolate(pts, rideDay, 1.0)));
}

/** Returns empirical altitude hypoxia power multiplier (interpolating fresh vs acclimatized by ride day). */
export function interpolateAltitudeMultiplier(
  model: EmpiricalPhysicsModel | null | undefined,
  elevationM: number,
  rideDay: number = 1
): number {
  if (!model?.altitudeFactor?.length || !Number.isFinite(elevationM)) return 1.0;
  const sorted = model.altitudeFactor;
  const freshPts = sorted.map((p) => ({ x: p.elevationM, y: p.freshMultiplier }));
  const acclPts = sorted.map((p) => ({ x: p.elevationM, y: p.acclimatizedMultiplier }));
  const fresh = linearInterpolate(freshPts, elevationM, 1.0);
  const accl = linearInterpolate(acclPts, elevationM, fresh);
  const acclBlend = Math.max(0, Math.min(1, (rideDay - 3) / 7));
  return Math.max(0.6, Math.min(1.05, fresh + acclBlend * (accl - fresh)));
}

/** Returns nighttime speed penalty multiplier for the given terrain characteristics. */
export function getNightSpeedMultiplier(
  model: EmpiricalPhysicsModel | null | undefined,
  grade: number,
  crr: number,
  roadClass: string
): number {
  const nm = model?.nightMultiplier;
  if (!nm) return 1.0;
  if (grade <= -0.04) return nm.steepDescent;
  const hw = (roadClass || '').toLowerCase();
  if (crr <= 0.01 && hw !== 'path' && hw !== 'footway' && hw !== 'bridleway') {
    return nm.paved;
  }
  if (crr <= 0.025) return nm.gravel;
  return nm.roughSingletrack;
}

/** Converts a raw compact tuple into a readable view object. */
export function unpackEmpiricalSegment(tuple: EmpiricalSegmentTuple): EmpiricalSegmentView {
  return {
    startKm: tuple[0],
    endKm: tuple[1],
    empiricalCrr: tuple[2],
    speedRatioP50: tuple[3],
    habProbAll: tuple[4],
    habProbFast: tuple[5],
    habFloorKmh: tuple[6],
    descentCapKmh: tuple[7],
    weatherVulnerability: tuple[8],
    nbSbRatio: tuple[9],
    sampleCount: tuple[10]
  };
}

/** O(1) cursor lookup for empirical 1 km segments (mirrors TerrainProfileService.getSurfaceWithCursor). */
export function getEmpiricalSegmentWithCursor(
  segments: ReadonlyArray<EmpiricalSegmentTuple>,
  km: number,
  startIdx: number
): { segment: EmpiricalSegmentTuple | null; nextIdx: number } {
  if (!segments.length) return { segment: null, nextIdx: 0 };
  let idx = Math.max(0, Math.min(segments.length - 1, startIdx));
  while (idx > 0 && segments[idx][0] > km) {
    idx--;
  }
  while (idx < segments.length - 1 && segments[idx][1] < km) {
    idx++;
  }
  return { segment: segments[idx], nextIdx: idx };
}

/** O(log N) binary-search interpolation of a ghost rider's position at elapsed race seconds. */
export function interpolateGhostAtElapsed(
  ghost: GhostTrackFile | null | undefined,
  elapsedSec: number
): { routeKm: number; stopped: boolean } | null {
  const samples = ghost?.samples;
  if (!samples || !samples.length || !Number.isFinite(elapsedSec)) return null;
  if (elapsedSec <= samples[0][0]) {
    return { routeKm: samples[0][1], stopped: samples[0][2] === 1 };
  }
  const last = samples[samples.length - 1];
  if (elapsedSec >= last[0]) {
    return { routeKm: last[1], stopped: last[2] === 1 };
  }

  let lo = 0;
  let hi = samples.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] <= elapsedSec) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const idx = Math.max(0, Math.min(samples.length - 2, hi));
  const s0 = samples[idx];
  const s1 = samples[idx + 1];
  const dt = s1[0] - s0[0];
  if (dt <= 0) {
    return { routeKm: s0[1], stopped: s0[2] === 1 };
  }
  const t = (elapsedSec - s0[0]) / dt;
  return {
    routeKm: Math.round((s0[1] + t * (s1[1] - s0[1])) * 100) / 100,
    stopped: s0[2] === 1 && s1[2] === 1
  };
}

function interpProgressCurveColumn(
  curve: ReadonlyArray<[number, number, number, number]>,
  km: number,
  col: 1 | 2 | 3
): number | null {
  if (!curve.length) return null;
  if (km <= curve[0][0]) return curve[0][col];
  const last = curve[curve.length - 1];
  if (km >= last[0]) return last[col];
  let lo = 0;
  let hi = curve.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (curve[mid][0] <= km) lo = mid + 1;
    else hi = mid - 1;
  }
  const idx = Math.max(0, Math.min(curve.length - 2, hi));
  const p0 = curve[idx];
  const p1 = curve[idx + 1];
  const dk = p1[0] - p0[0];
  if (dk <= 1e-6) return p0[col];
  const t = (km - p0[0]) / dk;
  return p0[col] + t * (p1[col] - p0[col]);
}

/**
 * Estimates P10 / P50 / P90 travel hours from `currentKm` to `targetKm` for a cohort archetype,
 * optionally scaled by the rider's rolling pace ratio (>1.0 = slower than median).
 */
export function estimateCohortArrivalWindow(
  cohort: CohortArchetype | null | undefined,
  currentKm: number,
  targetKm: number,
  currentPaceRatio: number = 1.0
): { p10Hours: number; p50Hours: number; p90Hours: number } | null {
  if (!cohort?.progressCurve?.length || targetKm <= currentKm) return null;
  const scale = Number.isFinite(currentPaceRatio) ? Math.max(0.5, Math.min(2.5, currentPaceRatio)) : 1.0;

  const p10Start = interpProgressCurveColumn(cohort.progressCurve, currentKm, 1);
  const p50Start = interpProgressCurveColumn(cohort.progressCurve, currentKm, 2);
  const p90Start = interpProgressCurveColumn(cohort.progressCurve, currentKm, 3);
  const p10End = interpProgressCurveColumn(cohort.progressCurve, targetKm, 1);
  const p50End = interpProgressCurveColumn(cohort.progressCurve, targetKm, 2);
  const p90End = interpProgressCurveColumn(cohort.progressCurve, targetKm, 3);

  if (
    p10Start === null ||
    p50Start === null ||
    p90Start === null ||
    p10End === null ||
    p50End === null ||
    p90End === null
  ) {
    return null;
  }

  return {
    p10Hours: Math.round(Math.max(0, p10End - p10Start) * scale * 100) / 100,
    p50Hours: Math.round(Math.max(0, p50End - p50Start) * scale * 100) / 100,
    p90Hours: Math.round(Math.max(0, p90End - p90Start) * scale * 100) / 100
  };
}

/**
 * Estimates where a rider's elapsed hours rank relative to historical checkpoint percentiles
 * (0 = faster than P10, 50 = median, 100 = slower than P90).
 */
export function computeCohortPercentile(
  cohorts: EmpiricalCohortsFile | null | undefined,
  routeKm: number,
  elapsedHours: number
): number | null {
  if (!cohorts?.checkpoints?.length || !Number.isFinite(elapsedHours) || elapsedHours < 0) {
    return null;
  }
  let nearest = cohorts.checkpoints[0];
  let bestDist = Math.abs(nearest.routeKm - routeKm);
  for (const cp of cohorts.checkpoints) {
    const d = Math.abs(cp.routeKm - routeKm);
    if (d < bestDist) {
      bestDist = d;
      nearest = cp;
    }
  }
  if (bestDist > 100) return null;

  const { p10Hours, p50Hours, p90Hours } = nearest;
  if (elapsedHours <= p10Hours) {
    return Math.round(Math.max(1, 10 * (elapsedHours / Math.max(0.1, p10Hours))));
  }
  if (elapsedHours <= p50Hours) {
    const span = Math.max(0.1, p50Hours - p10Hours);
    return Math.round(10 + 40 * ((elapsedHours - p10Hours) / span));
  }
  if (elapsedHours <= p90Hours) {
    const span = Math.max(0.1, p90Hours - p50Hours);
    return Math.round(50 + 40 * ((elapsedHours - p50Hours) / span));
  }
  const extra = (elapsedHours - p90Hours) / Math.max(1, p90Hours - p50Hours);
  return Math.round(Math.min(99, 90 + 9 * Math.min(1, extra)));
}
