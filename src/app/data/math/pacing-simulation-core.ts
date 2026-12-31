/**
 * Pure, framework-free cycling physics & pacing simulation core.
 * Shared verbatim by Angular services (`CyclingPhysicsEngine`, `PacingSimulationService`)
 * and the off-main-thread Web Worker (`eta-simulation.worker.ts`).
 * Zero Angular DI, zero browser globals.
 */

import {
  getEmpiricalSegmentWithCursor,
  interpolateAltitudeMultiplier,
  interpolateEffortMultiplier,
  interpolateFatigueMultiplier
} from './empirical-math';
import { calculateBearing } from './geo-math';
import {
  barometricAirDensity,
  computeEmpiricalWetCrr,
  computeHeatDeratingMultiplier,
  computePowerNeededForSpeed,
  computeSurfaceCrr,
  computeWetAdjustedCrr,
  DEFAULT_CDA,
  DEFAULT_RHO,
  ETA,
  G,
  STEP_METERS
} from './physics-constants';
import type { EmpiricalPhysicsModel, EmpiricalSegmentTuple } from '../models/empirical.model';
import type {
  RouteSegment,
  SimulationContext,
  SimulationMode,
  SurfaceInterval
} from '../models/physics.model';
import { isPhysicsPaceMode } from '../models/settings.model';

export type CoreTrackPointTuple = [number, number, number, number, number];

export interface WeatherPhysicsConditions {
  headwindMs?: number;
  rainMmH?: number;
  soilMoisture?: number;
  apparentTempC?: number;
}

export type WeatherPhysicsLookup = (
  routeKm: number,
  etaSeconds: number,
  travelBearingDeg: number
) => WeatherPhysicsConditions | null;

export interface WeatherGridPoint {
  km: number;
  headwindMs: number;
  rainMmH: number;
  soilMoisture: number;
  apparentTempC?: number;
}

export interface EmpiricalSimulationConfig {
  physicsModel: EmpiricalPhysicsModel;
  segments: EmpiricalSegmentTuple[];
  startRideDay?: number;
}

export interface SimulateCoreParams {
  trackPoints: ReadonlyArray<CoreTrackPointTuple>;
  smoothedElevations: ReadonlyArray<number>;
  surfaceIntervals: ReadonlyArray<SurfaceInterval>;
  startKm: number;
  maxDistanceKm: number;
  context: SimulationContext;
  calibration?: number;
  fatigueDriftEnabled?: boolean;
  consumableMassDepletionKg?: number;
  empirical?: EmpiricalSimulationConfig | null;
  weatherLookup?: WeatherPhysicsLookup | null;
  weatherGrid?: ReadonlyArray<WeatherGridPoint> | null;
}

/** Max safe downhill speed (km/h) for a given rolling resistance and grade. */
export function getMaxSafeDescentSpeedCore(
  grade: number,
  crr: number,
  descentSkillFactor: number = 1.0
): number {
  let maxSpd: number;
  if (crr <= 0.008) maxSpd = 62.0;
  else if (crr <= 0.016) maxSpd = 45.0;
  else if (crr <= 0.024) maxSpd = 38.0;
  else if (crr <= 0.035) maxSpd = 28.0;
  else maxSpd = 22.0;
  void grade;
  return maxSpd * (Number.isFinite(descentSkillFactor) && descentSkillFactor > 0 ? descentSkillFactor : 1.0);
}

/** Computes sustainable power after heat-stress derating above 28°C (-2%/°C, floor 0.70x). */
export function applyHeatDeratingCore(watts: number, apparentTempC?: number): number {
  return watts * computeHeatDeratingMultiplier(apparentTempC);
}

/**
 * Computes multi-hour fatigue drift multiplier: 1.0 up to 4h, -0.8%/h thereafter, floor 0.75x.
 */
export function applyFatigueDriftMultiplierCore(cumulativeRidingHours: number): number {
  if (!Number.isFinite(cumulativeRidingHours) || cumulativeRidingHours <= 4) {
    return 1.0;
  }
  return Math.max(0.75, 1 - (cumulativeRidingHours - 4) * 0.008);
}

/** Computes intra-day fatigue multiplier (-0.5%/h after hour 6 of a 14h riding day, floor 0.94x). */
export function applyIntraDayFatigueMultiplierCore(
  cumulativeRidingHours: number,
  ridingDayHours: number = 14
): number {
  if (!Number.isFinite(cumulativeRidingHours) || cumulativeRidingHours <= 0) {
    return 1.0;
  }
  const hourOfDay = cumulativeRidingHours % ridingDayHours;
  if (hourOfDay <= 6) {
    return 1.0;
  }
  return Math.max(0.94, 1 - (hourOfDay - 6) * 0.005);
}

/** Computes rider sustainable power after gentle multi-hour fatigue drift. */
export function applyFatigueDriftCore(watts: number, cumulativeRidingHours: number): number {
  return watts * applyFatigueDriftMultiplierCore(cumulativeRidingHours);
}

function solveSpeedByBisection(residual: (v: number) => number, headwindMs: number): number {
  const minV = 0.1;
  let hi = Math.max(10.0, Math.abs(headwindMs) + 20.0);
  let fHi = residual(hi);
  let guard = 0;
  while (fHi < 0 && hi < 120.0 && guard < 12) {
    hi *= 1.6;
    fHi = residual(hi);
    guard++;
  }

  if (fHi <= 0) {
    return hi;
  }

  let lo = minV;
  if (headwindMs < 0) {
    const tailwindEq = Math.max(minV, Math.abs(headwindMs));
    if (tailwindEq < hi && residual(tailwindEq) < 0) {
      lo = tailwindEq;
    }
  }

  if (residual(lo) >= 0) {
    if (residual(minV) >= 0) {
      return minV;
    }
    lo = minV;
  }

  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    const fMid = residual(mid);
    if (Math.abs(fMid) < 1e-4 || hi - lo < 1e-5) {
      return mid;
    }
    if (fMid < 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return 0.5 * (lo + hi);
}

/** Solves steady-state cycling speed (km/h) via Newton-Raphson with bisection fallback. */
export function solveRidingSpeedCore(
  powerWatts: number,
  grade: number,
  crr: number,
  massKg: number,
  cda: number = DEFAULT_CDA,
  rho?: number,
  eta: number = ETA,
  headwindMs: number = 0,
  elevationMeters?: number,
  descentCapCrr?: number,
  descentSkillFactor: number = 1.0
): number {
  const capCrr =
    descentCapCrr !== undefined && Number.isFinite(descentCapCrr) ? descentCapCrr : crr;
  const effectiveRho =
    rho !== undefined && Number.isFinite(rho)
      ? rho
      : elevationMeters !== undefined && Number.isFinite(elevationMeters)
        ? barometricAirDensity(elevationMeters)
        : DEFAULT_RHO;

  const theta = Math.atan(grade);
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  const A = 0.5 * effectiveRho * cda;
  const B = massKg * G * (sinTheta + crr * cosTheta);
  const pWheel = Math.max(0, powerWatts * eta);
  const w = Number.isFinite(headwindMs) ? headwindMs : 0;

  const residual = (v: number): number => {
    const vRel = v + w;
    return A * vRel * Math.abs(vRel) * v + B * v - pWheel;
  };

  const derivative = (v: number): number => {
    const vRel = v + w;
    const absRel = Math.abs(vRel);
    return A * (2 * absRel * v + vRel * absRel) + B;
  };

  if (w === 0 && B < 0 && pWheel <= 0) {
    const vTerm = Math.sqrt(Math.abs(B) / A);
    return (
      Math.round(
        Math.min(getMaxSafeDescentSpeedCore(grade, capCrr, descentSkillFactor), vTerm * 3.6) * 100
      ) / 100
    );
  }

  let v: number;
  if (B < 0) {
    const vTerm = Math.sqrt(Math.abs(B) / A);
    v = Math.max(0.5, vTerm + (w < 0 ? Math.abs(w) : 0) + 1.0);
  } else if (w < 0) {
    v = Math.max(1.0, Math.abs(w) + 1.0);
  } else {
    v = Math.max(1.0, pWheel / (B + 1.0));
  }

  let newtonConverged = false;
  for (let iter = 0; iter < 12; iter++) {
    const f = residual(v);
    const fPrime = derivative(v);
    if (!Number.isFinite(f) || !Number.isFinite(fPrime) || fPrime <= 1e-6) {
      break;
    }

    const vNext = v - f / fPrime;
    if (!Number.isFinite(vNext) || vNext <= 0.1) {
      break;
    }
    if (Math.abs(vNext - v) < 1e-5) {
      v = vNext;
      newtonConverged = Math.abs(residual(v)) < 0.5;
      break;
    }
    v = vNext;
  }

  if (!newtonConverged) {
    v = solveSpeedByBisection(residual, w);
  }

  let speedKmh = Math.max(0.1, v) * 3.6;

  if (grade < 0) {
    speedKmh = Math.min(getMaxSafeDescentSpeedCore(grade, capCrr, descentSkillFactor), speedKmh);
  }

  return Math.round(speedKmh * 100) / 100;
}

/** Computes hike-a-bike pushing speed (km/h) adjusted for grade, firmness, mass, and skill factor. */
export function calculateHikeSpeedCore(
  grade: number,
  tracktype: string,
  massKg: number,
  baseHikeKmh: number,
  hikeSpeedFactor: number = 1.0
): number {
  const positiveGrade = Math.max(0, grade);
  const gradeFactor = 1.0 / (1.0 + 3.0 * positiveGrade);

  const tt = (tracktype || '').toLowerCase();
  let firmnessFactor = 0.95;
  if (tt === 'grade1') firmnessFactor = 1.00;
  else if (tt === 'grade2') firmnessFactor = 0.96;
  else if (tt === 'grade3') firmnessFactor = 0.90;
  else if (tt === 'grade4') firmnessFactor = 0.82;
  else if (tt === 'grade5') firmnessFactor = 0.72;

  const weightFactor = Math.max(0.75, Math.min(1.20, (85.0 / Math.max(40, massKg)) ** 0.25));
  const skill = Number.isFinite(hikeSpeedFactor) && hikeSpeedFactor > 0 ? hikeSpeedFactor : 1.0;

  const speed = baseHikeKmh * gradeFactor * firmnessFactor * weightFactor * skill;
  return Math.max(0.8, Math.round(speed * 100) / 100);
}

function getSmoothedEleWithCursor(
  pts: ReadonlyArray<CoreTrackPointTuple>,
  smoothed: ReadonlyArray<number>,
  km: number,
  startIdx: number
): { ele: number; nextIdx: number } {
  if (!pts.length) return { ele: 0, nextIdx: 0 };
  const useSmoothed = smoothed.length === pts.length;
  if (!useSmoothed || pts.length < 2) {
    let idx = Math.max(0, Math.min(pts.length - 1, startIdx));
    while (idx > 0 && pts[idx][3] > km) idx--;
    while (idx < pts.length - 1 && pts[idx + 1][3] <= km) idx++;
    if (idx >= pts.length - 1) return { ele: pts[pts.length - 1][2], nextIdx: idx };
    const dKm = pts[idx + 1][3] - pts[idx][3];
    if (dKm <= 0.0001) return { ele: pts[idx][2], nextIdx: idx };
    const ratio = Math.max(0, Math.min(1, (km - pts[idx][3]) / dKm));
    return { ele: pts[idx][2] + ratio * (pts[idx + 1][2] - pts[idx][2]), nextIdx: idx };
  }

  let idx = Math.max(0, Math.min(pts.length - 1, startIdx));
  while (idx > 0 && pts[idx][3] > km) idx--;
  while (idx < pts.length - 1 && pts[idx + 1][3] <= km) idx++;
  if (idx >= pts.length - 1) return { ele: smoothed[pts.length - 1], nextIdx: idx };
  const dKm = pts[idx + 1][3] - pts[idx][3];
  if (dKm <= 0.0001) return { ele: smoothed[idx], nextIdx: idx };
  const ratio = Math.max(0, Math.min(1, (km - pts[idx][3]) / dKm));
  return { ele: smoothed[idx] + ratio * (smoothed[idx + 1] - smoothed[idx]), nextIdx: idx };
}

function getSurfaceWithCursorCore(
  intervals: ReadonlyArray<SurfaceInterval>,
  km: number,
  startIdx: number
): { roadClass: string; surface: string; tracktype: string; nextIdx: number } {
  if (!intervals.length) {
    return { roadClass: 'unclassified', surface: 'gravel', tracktype: 'grade2', nextIdx: 0 };
  }
  let idx = Math.max(0, Math.min(intervals.length - 1, startIdx));
  while (idx > 0 && km < intervals[idx][0]) idx--;
  while (idx < intervals.length - 1 && km > intervals[idx][1]) idx++;
  const cur = intervals[idx];
  return { roadClass: cur[2], surface: cur[3], tracktype: cur[4], nextIdx: idx };
}

function lookupWeatherGrid(
  grid: ReadonlyArray<WeatherGridPoint>,
  km: number,
  cursor: number
): { cond: WeatherGridPoint | null; nextIdx: number } {
  if (!grid.length) return { cond: null, nextIdx: 0 };
  let idx = Math.max(0, Math.min(grid.length - 1, cursor));
  while (idx > 0 && grid[idx].km > km) idx--;
  while (idx < grid.length - 1 && grid[idx + 1].km <= km) idx++;
  if (idx < grid.length - 1) {
    const d0 = Math.abs(km - grid[idx].km);
    const d1 = Math.abs(grid[idx + 1].km - km);
    return { cond: d1 < d0 ? grid[idx + 1] : grid[idx], nextIdx: idx };
  }
  return { cond: grid[idx], nextIdx: idx };
}

/**
 * Pure synchronous simulation over 50 m microsegments.
 * Can execute directly in Angular services or inside a Web Worker with zero DOM/DI dependencies.
 */
export function simulateRouteSegmentsCore(params: SimulateCoreParams): RouteSegment[] {
  const { trackPoints: pts, smoothedElevations, surfaceIntervals: intervals, startKm, maxDistanceKm } = params;
  if (!pts.length) return [];

  const maxRouteKm = pts[pts.length - 1][3];
  if (startKm >= maxRouteKm || maxDistanceKm <= 0) return [];

  const ctx = params.context;
  const cda = ctx.cdaM2 !== undefined && Number.isFinite(ctx.cdaM2) ? ctx.cdaM2 : DEFAULT_CDA;
  const descentSkill =
    ctx.descentSkillFactor !== undefined && Number.isFinite(ctx.descentSkillFactor) && ctx.descentSkillFactor > 0
      ? ctx.descentSkillFactor
      : 1.0;
  const hikeSkill =
    ctx.hikeSpeedFactor !== undefined && Number.isFinite(ctx.hikeSpeedFactor) && ctx.hikeSpeedFactor > 0
      ? ctx.hikeSpeedFactor
      : 1.0;
  const fatigueEnabled = Boolean(params.fatigueDriftEnabled ?? ctx.fatigueDriftEnabled);

  const stepKm = STEP_METERS / 1000;
  const distanceToSimulate = Math.min(maxDistanceKm, maxRouteKm - startKm);
  const totalSteps = Math.max(1, Math.ceil(distanceToSimulate / stepKm));

  const maxSurgeDurationSec = ctx.climbSurgeDurationMinutes * 60;
  const cooloffLimitSec = 15 * 60;
  const rawCalibration = params.calibration ?? 1.0;
  const calibration = Number.isFinite(rawCalibration) ? Math.max(0.6, Math.min(1.5, rawCalibration)) : 1.0;

  let eleCursor = 0;
  let surfCursor = 0;
  let empiricalCursor = 0;
  let weatherCursor = 0;
  let prevEle = getSmoothedEleWithCursor(pts, smoothedElevations, startKm, 0).ele;
  let climbSurgeElapsedSec = 0;
  let inCooloff = false;
  let cooloffElapsedSec = 0;
  let cumulativeDistanceKm = 0;
  let cumulativeSeconds = 0;

  const isPhysics = isPhysicsPaceMode(ctx.paceMode);
  const empCfg = params.empirical && isPhysics ? params.empirical : null;
  const segments = new Array<RouteSegment>(totalSteps);

  for (let i = 0; i < totalSteps; i++) {
    const segStartKm = startKm + i * stepKm;
    const segEndKm = segStartKm + stepKm;

    const { ele: endEle, nextIdx: nextEleIdx } = getSmoothedEleWithCursor(
      pts,
      smoothedElevations,
      segEndKm,
      eleCursor
    );
    eleCursor = nextEleIdx;
    const startEle = prevEle;
    prevEle = endEle;

    const eleDelta = endEle - startEle;
    const grade = eleDelta / STEP_METERS;
    const avgEleM = 0.5 * (startEle + endEle);
    const rho = barometricAirDensity(avgEleM);

    const { roadClass, surface, tracktype, nextIdx: nextSurfIdx } = getSurfaceWithCursorCore(
      intervals,
      segStartKm,
      surfCursor
    );
    surfCursor = nextSurfIdx;

    let headwindMs = 0;
    let rainMmH = 0;
    let soilMoisture = 0;
    let apparentTempC: number | undefined;

    if (params.weatherLookup) {
      const idxA = Math.max(0, Math.min(pts.length - 1, nextEleIdx));
      const idxB = Math.min(pts.length - 1, idxA + 1);
      const bearing =
        idxB > idxA
          ? calculateBearing(pts[idxA][0], pts[idxA][1], pts[idxB][0], pts[idxB][1])
          : 0;
      const cond = params.weatherLookup(segStartKm, cumulativeSeconds, bearing);
      if (cond) {
        headwindMs = Number.isFinite(cond.headwindMs) ? cond.headwindMs! : 0;
        rainMmH = Number.isFinite(cond.rainMmH) ? cond.rainMmH! : 0;
        soilMoisture = Number.isFinite(cond.soilMoisture) ? cond.soilMoisture! : 0;
        apparentTempC = cond.apparentTempC;
      }
    } else if (params.weatherGrid && params.weatherGrid.length > 0) {
      const wRes = lookupWeatherGrid(params.weatherGrid, segStartKm, weatherCursor);
      weatherCursor = wRes.nextIdx;
      if (wRes.cond) {
        headwindMs = Number.isFinite(wRes.cond.headwindMs) ? wRes.cond.headwindMs : 0;
        rainMmH = Number.isFinite(wRes.cond.rainMmH) ? wRes.cond.rainMmH : 0;
        soilMoisture = Number.isFinite(wRes.cond.soilMoisture) ? wRes.cond.soilMoisture : 0;
        apparentTempC = wRes.cond.apparentTempC;
      }
    }

    let empSeg: EmpiricalSegmentTuple | null = null;
    if (empCfg && empCfg.segments.length > 0) {
      const empRes = getEmpiricalSegmentWithCursor(empCfg.segments, segStartKm, empiricalCursor);
      empiricalCursor = empRes.nextIdx;
      empSeg = empRes.segment;
    }

    const baseOsmCrr = computeSurfaceCrr(surface, tracktype, roadClass);
    const osmCrr = computeWetAdjustedCrr(baseOsmCrr, surface, rainMmH, soilMoisture);
    let crr = osmCrr;
    if (empSeg && empSeg[10] >= 10) {
      crr = computeEmpiricalWetCrr(empSeg[2], surface, empSeg[8], rainMmH, soilMoisture);
    }

    let effectiveMassKg = ctx.totalSystemMassKg;
    if (params.consumableMassDepletionKg && params.consumableMassDepletionKg > 0 && maxRouteKm > 0) {
      const progress = Math.max(0, Math.min(1, segStartKm / maxRouteKm));
      effectiveMassKg = Math.max(40, ctx.totalSystemMassKg - params.consumableMassDepletionKg * progress);
    }

    const ridingHours = cumulativeSeconds / 3600;
    const rideDay = (empCfg?.startRideDay ?? 1) + ridingHours / 14;
    const heatBaseWatts = applyHeatDeratingCore(ctx.powerWatts, apparentTempC);
    let baseWatts = heatBaseWatts;
    if (empCfg) {
      baseWatts *= interpolateEffortMultiplier(empCfg.physicsModel, grade * 100);
      baseWatts *= interpolateAltitudeMultiplier(empCfg.physicsModel, avgEleM, rideDay);
    }
    if (fatigueEnabled) {
      const multiDayMult = empCfg
        ? interpolateFatigueMultiplier(empCfg.physicsModel, ridingHours)
        : applyFatigueDriftMultiplierCore(ridingHours);
      const intraDayMult = applyIntraDayFatigueMultiplierCore(ridingHours);
      baseWatts *= multiDayMult * intraDayMult;
    }
    const surgeFactor = 1 + Math.max(0, ctx.climbSurgePercent) / 100;
    const effectiveMaxSurgeWatts = Math.min(heatBaseWatts * 1.65, baseWatts * surgeFactor);

    let mode: SimulationMode = 'riding';
    let speedKmh = ctx.flatSpeedKmh;
    let effectivePowerWatts = baseWatts;

    if (ctx.paceMode === 'speed') {
      speedKmh = Math.max(1.0, ctx.flatSpeedKmh);
      mode = 'riding';
      effectivePowerWatts = ctx.powerWatts;
    } else {
      if (inCooloff && grade <= 0.001) {
        inCooloff = false;
        cooloffElapsedSec = 0;
        climbSurgeElapsedSec = 0;
      }

      if (inCooloff) {
        mode = 'hike_a_bike';
        effectivePowerWatts = 0;
        speedKmh = calculateHikeSpeedCore(
          grade,
          tracktype,
          effectiveMassKg,
          ctx.hikeBikeBaseSpeedKmh,
          hikeSkill
        );
        const duration = STEP_METERS / (speedKmh / 3.6);
        cooloffElapsedSec += duration;
        if (cooloffElapsedSec >= cooloffLimitSec) {
          inCooloff = false;
          cooloffElapsedSec = 0;
          climbSurgeElapsedSec = 0;
        }
      } else {
        const normalSpeed = solveRidingSpeedCore(
          baseWatts,
          grade,
          crr,
          effectiveMassKg,
          cda,
          rho,
          ETA,
          headwindMs,
          undefined,
          osmCrr,
          descentSkill
        );

        if (normalSpeed >= ctx.hikeBikeThresholdKmh || grade <= 0.015) {
          mode = 'riding';
          effectivePowerWatts = Math.round(baseWatts);
          speedKmh = normalSpeed;

          if (grade <= 0.02 && climbSurgeElapsedSec > 0) {
            const segDur = STEP_METERS / (speedKmh / 3.6);
            climbSurgeElapsedSec = Math.max(0, climbSurgeElapsedSec - segDur * 0.5);
          }
        } else {
          const neededPower = computePowerNeededForSpeed(
            ctx.hikeBikeThresholdKmh,
            grade,
            crr,
            effectiveMassKg,
            cda,
            rho,
            ETA,
            headwindMs
          );

          if (neededPower <= effectiveMaxSurgeWatts && climbSurgeElapsedSec < maxSurgeDurationSec) {
            mode = 'climb_surge';
            effectivePowerWatts = Math.round(Math.min(effectiveMaxSurgeWatts, neededPower));
            speedKmh = ctx.hikeBikeThresholdKmh;
            const segDur = STEP_METERS / (speedKmh / 3.6);
            climbSurgeElapsedSec += segDur;
            if (climbSurgeElapsedSec >= maxSurgeDurationSec) {
              inCooloff = true;
              cooloffElapsedSec = 0;
            }
          } else {
            mode = 'hike_a_bike';
            effectivePowerWatts = 0;
            speedKmh = calculateHikeSpeedCore(
              grade,
              tracktype,
              effectiveMassKg,
              ctx.hikeBikeBaseSpeedKmh,
              hikeSkill
            );
            if (climbSurgeElapsedSec >= maxSurgeDurationSec) {
              inCooloff = true;
              cooloffElapsedSec = 0;
            }
          }
        }
      }
    }

    if (empSeg && isPhysicsPaceMode(ctx.paceMode)) {
      const habProbAll = empSeg[4];
      const habProbFast = empSeg[5];
      const habFloorKmh = empSeg[6];
      const descentCapKmh = empSeg[7];

      const isStrongRider = ctx.powerWatts >= 140;
      const habTriggered = isStrongRider
        ? habProbFast >= 0.65
        : habProbAll >= 0.75 || habProbFast >= 0.65;

      if (grade > 0.055 && habFloorKmh !== null && habTriggered) {
        mode = 'hike_a_bike';
        effectivePowerWatts = 0;
        const habTierScale = Math.min(1.45, 1 + Math.max(0, ctx.powerWatts - 100) * 0.002);
        const scaledFloor = Math.max(0.8, habFloorKmh * habTierScale * hikeSkill);
        speedKmh = Math.min(speedKmh, scaledFloor);
      } else if (grade < -0.025 && descentCapKmh !== null) {
        const descTierScale = Math.max(
          0.82,
          Math.min(1.18, 0.82 + ((ctx.powerWatts - 80) / 100) * 0.26)
        );
        const scaledCap = Math.max(5.0, descentCapKmh * descTierScale * descentSkill);
        if (speedKmh > scaledCap) {
          speedKmh = scaledCap;
        }
      }
    }

    if (calibration !== 1.0) {
      speedKmh = Math.max(0.5, speedKmh * calibration);
    }

    const durationSeconds = STEP_METERS / Math.max(0.1, speedKmh / 3.6);
    cumulativeDistanceKm += stepKm;
    cumulativeSeconds += durationSeconds;

    segments[i] = {
      index: i,
      startKm: segStartKm,
      endKm: segEndKm,
      lengthMeters: STEP_METERS,
      startElevationM: startEle,
      endElevationM: endEle,
      grade: Math.round(grade * 1000) / 1000,
      roadClass,
      surface,
      tracktype,
      crr,
      mode,
      effectivePowerWatts,
      speedKmh: Math.round(speedKmh * 10) / 10,
      durationSeconds: Math.round(durationSeconds * 10) / 10,
      climbSurgeElapsedSec: Math.round(climbSurgeElapsedSec),
      inCooloff,
      cooloffElapsedSec: Math.round(cooloffElapsedSec),
      cumulativeDistanceKm: Math.round(cumulativeDistanceKm * 100) / 100,
      cumulativeSeconds: Math.round(cumulativeSeconds)
    };
  }

  return segments;
}
