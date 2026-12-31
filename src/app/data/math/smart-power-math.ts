/**
 * Pure inverse-physics Smart Power estimation from the rider's 24h / 30-60m GPS telemetry.
 * Zero Angular DI, zero browser globals.
 */

import {
  getEmpiricalSegmentWithCursor,
  interpolateAltitudeMultiplier,
  interpolateEffortMultiplier
} from './empirical-math';
import { calculateBearing, haversineMeters } from './geo-math';
import {
  barometricAirDensity,
  computeEmpiricalWetCrr,
  computeHeatDeratingMultiplier,
  computePowerNeededForSpeed,
  computeSurfaceCrr,
  computeWetAdjustedCrr,
  DEFAULT_CDA,
  ETA
} from './physics-constants';
import type { EmpiricalPhysicsModel, EmpiricalSegmentTuple } from '../models/empirical.model';
import type { SmartPowerWindowMinutes } from '../models/settings.model';
import {
  ROLLING_TELEMETRY_RETENTION_MS,
  type RollingTelemetryPoint,
  type SmartPowerConfidence,
  type SmartPowerEstimate
} from '../models/telemetry.model';

export interface SmartWeatherConditions {
  headwindMs?: number;
  rainMmH?: number;
  soilMoisture?: number;
  apparentTempC?: number;
}

export interface EstimateSmartPowerInput {
  points: ReadonlyArray<RollingTelemetryPoint>;
  nowMs?: number;
  windowMinutes?: SmartPowerWindowMinutes;
  fallbackPowerWatts: number;
  totalSystemMassKg: number;
  hikeBikeThresholdKmh?: number;
  activeRouteId?: string | null;
  empiricalModel?: EmpiricalPhysicsModel | null;
  empiricalSegments?: ReadonlyArray<EmpiricalSegmentTuple> | null;
  getSurfaceAtKm?: (km: number) => { roadClass: string; surface: string; tracktype: string };
  getElevationAtKm?: (km: number) => number;
  getRideDayAtKm?: (km: number) => number;
  baseRideDay?: number;
  getWeatherAtKmAndTimestamp?: (
    routeKm: number,
    timestampMs: number,
    travelBearingDeg: number
  ) => SmartWeatherConditions | null;
}

interface MovingMacroInterval {
  startTs: number;
  endTs: number;
  midTs: number;
  dtSec: number;
  speedKmh: number;
  grade: number;
  midEleM: number;
  midKm: number | null;
  onActiveRoute: boolean;
  bearingDeg: number;
  avgAccuracyM: number;
}

interface PowerSample {
  midTs: number;
  dtSec: number;
  mechWatts: number;
  normWatts: number;
  recencyWeight: number;
  priorWeight: number;
}

const MIN_INTERVAL_DT_SEC = 25;
const TARGET_INTERVAL_DT_SEC = 45;
const MAX_SUBSTEP_GAP_SEC = 180;
const MAX_INTERVAL_DT_SEC = 300;
const MAX_ACCURACY_METERS = 50;
const MIN_MOVING_SPEED_KMH = 2.0;
const MAX_PLAUSIBLE_SPEED_KMH = 75.0;
const MIN_DESCENT_GRADE_FOR_POWER = -0.02;
const MIN_COASTING_POWER_W = 15;
const PRIOR_HOLD_MAX_AGE_MS = 4 * 60 * 60 * 1000;

/** Aggregates noisy 15s fixes into clean ~45-90s moving intervals while skipping stops and gaps. */
export function buildMovingMacroIntervals(
  points: ReadonlyArray<RollingTelemetryPoint>,
  nowMs: number,
  activeRouteId?: string | null,
  getElevationAtKm?: (km: number) => number
): MovingMacroInterval[] {
  const cutoff24h = nowMs - ROLLING_TELEMETRY_RETENTION_MS;
  const clean = points
    .filter(
      (p) =>
        Number.isFinite(p.timestamp) &&
        p.timestamp >= cutoff24h &&
        p.timestamp <= nowMs + 60_000 &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon) &&
        (p.accuracyM === null || !Number.isFinite(p.accuracyM) || p.accuracyM <= MAX_ACCURACY_METERS)
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);

  if (clean.length < 2) {
    return [];
  }

  const intervals: MovingMacroInterval[] = [];
  let bucket: RollingTelemetryPoint[] = [clean[0]];
  let pathDistM = 0;

  const flushBucket = (): void => {
    if (bucket.length < 2) {
      bucket = [];
      pathDistM = 0;
      return;
    }

    const first = bucket[0];
    const last = bucket[bucket.length - 1];
    const dtSec = (last.timestamp - first.timestamp) / 1000;

    if (dtSec >= MIN_INTERVAL_DT_SEC && dtSec <= MAX_INTERVAL_DT_SEC) {
      const chordM = haversineMeters(first.lat, first.lon, last.lat, last.lon);
      // Reject GPS jitter loops where cumulative path back-and-forth shows negligible net displacement
      if (pathDistM >= 15 && !(pathDistM < 120 && chordM / pathDistM < 0.35)) {
        const sameActiveRoute =
          Boolean(first.routeId) &&
          first.routeId === last.routeId &&
          (!activeRouteId || first.routeId === activeRouteId) &&
          !first.offRoute &&
          !last.offRoute &&
          first.routeKm !== null &&
          last.routeKm !== null &&
          Number.isFinite(first.routeKm) &&
          Number.isFinite(last.routeKm);

        let distM = pathDistM;
        let midKm: number | null = null;
        if (sameActiveRoute && first.routeKm !== null && last.routeKm !== null) {
          midKm = 0.5 * (first.routeKm + last.routeKm);
          const routeDeltaM = Math.abs(last.routeKm - first.routeKm) * 1000;
          if (
            routeDeltaM >= 20 &&
            Math.abs(routeDeltaM - pathDistM) / Math.max(25, pathDistM) <= 0.35
          ) {
            distM = routeDeltaM;
          }
        }

        const speedKmh = (distM / dtSec) * 3.6;
        if (speedKmh >= MIN_MOVING_SPEED_KMH && speedKmh <= MAX_PLAUSIBLE_SPEED_KMH) {
          let e0: number | null = null;
          let e1: number | null = null;

          if (sameActiveRoute && first.routeKm !== null && last.routeKm !== null) {
            e0 =
              first.routeEleM !== null && Number.isFinite(first.routeEleM)
                ? first.routeEleM
                : getElevationAtKm
                  ? getElevationAtKm(first.routeKm)
                  : null;
            e1 =
              last.routeEleM !== null && Number.isFinite(last.routeEleM)
                ? last.routeEleM
                : getElevationAtKm
                  ? getElevationAtKm(last.routeKm)
                  : null;
          }

          let grade = 0;
          let midEleM = 0;
          if (e0 !== null && e1 !== null && Number.isFinite(e0) && Number.isFinite(e1)) {
            grade = distM >= 20 ? (e1 - e0) / distM : 0;
            midEleM = 0.5 * (e0 + e1);
          } else if (
            first.gpsEleM !== null &&
            last.gpsEleM !== null &&
            Number.isFinite(first.gpsEleM) &&
            Number.isFinite(last.gpsEleM)
          ) {
            midEleM = 0.5 * (first.gpsEleM + last.gpsEleM);
            if (distM >= 80) {
              const gpsGrade = (last.gpsEleM - first.gpsEleM) / distM;
              if (Math.abs(gpsGrade) <= 0.35) {
                grade = gpsGrade;
              }
            }
          }

          grade = Math.max(-0.35, Math.min(0.35, grade));

          let accSum = 0;
          let accCount = 0;
          for (const pt of bucket) {
            if (pt.accuracyM !== null && Number.isFinite(pt.accuracyM)) {
              accSum += pt.accuracyM;
              accCount++;
            }
          }

          intervals.push({
            startTs: first.timestamp,
            endTs: last.timestamp,
            midTs: 0.5 * (first.timestamp + last.timestamp),
            dtSec,
            speedKmh,
            grade,
            midEleM,
            midKm,
            onActiveRoute: sameActiveRoute,
            bearingDeg: calculateBearing(first.lat, first.lon, last.lat, last.lon),
            avgAccuracyM: accCount > 0 ? accSum / accCount : 10
          });
        }
      }
    }

    bucket = [];
    pathDistM = 0;
  };

  for (let i = 1; i < clean.length; i++) {
    const prev = bucket[bucket.length - 1];
    const curr = clean[i];
    const subDtSec = (curr.timestamp - prev.timestamp) / 1000;

    if (subDtSec <= 0 || subDtSec > MAX_SUBSTEP_GAP_SEC || prev.routeId !== curr.routeId) {
      flushBucket();
      bucket = [curr];
      continue;
    }

    const subDistM = haversineMeters(prev.lat, prev.lon, curr.lat, curr.lon);
    const subSpeedKmh = (subDistM / subDtSec) * 3.6;
    const doppler = curr.speedKph;
    const isStoppedStep =
      subDtSec >= 10 &&
      subSpeedKmh < MIN_MOVING_SPEED_KMH &&
      (doppler === null || !Number.isFinite(doppler) || doppler < MIN_MOVING_SPEED_KMH);

    if (isStoppedStep) {
      flushBucket();
      bucket = [curr];
      continue;
    }

    bucket.push(curr);
    pathDistM += subDistM;

    const bucketDtSec = (curr.timestamp - bucket[0].timestamp) / 1000;
    if (bucketDtSec >= TARGET_INTERVAL_DT_SEC) {
      flushBucket();
      // Share endpoint so consecutive macro-intervals tile time cleanly with zero gaps
      bucket = [curr];
    }
  }

  flushBucket();
  return intervals;
}

function weightedRobustMean(values: ReadonlyArray<{ val: number; w: number }>): number | null {
  if (!values.length) return null;
  const totalW = values.reduce((acc, v) => acc + v.w, 0);
  if (totalW <= 0) return null;

  const sorted = values.slice().sort((a, b) => a.val - b.val);
  let cumW = 0;
  let median = sorted[sorted.length - 1].val;
  for (const item of sorted) {
    cumW += item.w;
    if (cumW >= totalW * 0.5) {
      median = item.val;
      break;
    }
  }

  const lo = median * 0.45;
  const hi = median * 1.85;
  let inlierSum = 0;
  let inlierW = 0;
  for (const item of sorted) {
    if (item.val >= lo && item.val <= hi) {
      inlierSum += item.val * item.w;
      inlierW += item.w;
    }
  }

  return inlierW > 0 ? inlierSum / inlierW : median;
}

/**
 * Estimates normalized flat-baseline sustainable watts from 24h telemetry and the last 30/60m window.
 */
export function estimateSmartPower(input: EstimateSmartPowerInput): SmartPowerEstimate {
  const nowMs = input.nowMs ?? Date.now();
  const windowMinutes: SmartPowerWindowMinutes = input.windowMinutes === 30 ? 30 : 60;
  const windowCutoffMs = nowMs - windowMinutes * 60_000;
  const fallbackWatts = Math.max(
    40,
    Math.min(450, Math.round(Number.isFinite(input.fallbackPowerWatts) ? input.fallbackPowerWatts : 150))
  );
  const massKg = Math.max(40, Number.isFinite(input.totalSystemMassKg) ? input.totalSystemMassKg : 90);
  const hikeThreshKmh = Math.max(1.5, input.hikeBikeThresholdKmh ?? 6.0);

  const validPoints = input.points.filter(
    (p) =>
      Number.isFinite(p.timestamp) &&
      p.timestamp >= nowMs - ROLLING_TELEMETRY_RETENTION_MS &&
      p.timestamp <= nowMs + 60_000
  );
  const lastPointTimestamp =
    validPoints.length > 0 ? validPoints[validPoints.length - 1].timestamp : null;

  const macroIntervals = buildMovingMacroIntervals(
    validPoints,
    nowMs,
    input.activeRouteId,
    input.getElevationAtKm
  );

  if (macroIntervals.length === 0) {
    return {
      watts: fallbackWatts,
      confidence: 'insufficient',
      usingFallback: true,
      windowMinutes,
      movingMinutesUsed: 0,
      movingHours24h: 0,
      sampleCount: 0,
      pointCount24h: validPoints.length,
      rawMechanicalWatts: null,
      trendDeltaWatts: null,
      lastPointTimestamp
    };
  }

  let empCursor = 0;
  let cumulativeMovingSec = 0;
  const recentSamples: PowerSample[] = [];
  const priorSamples: PowerSample[] = [];
  const tauRecentMs = windowMinutes * 60_000 * 0.65;
  const tauPriorMs = 8 * 60 * 60 * 1000;

  for (const iv of macroIntervals) {
    cumulativeMovingSec += iv.dtSec;

    // Exclude steep descents where brakes/cornering dominate speed instead of leg power
    if (iv.grade <= MIN_DESCENT_GRADE_FOR_POWER) {
      continue;
    }
    if (iv.grade > 0.03 && iv.speedKmh < hikeThreshKmh) {
      continue;
    }

    const kmForLookup = iv.onActiveRoute && iv.midKm !== null ? iv.midKm : null;
    const surf =
      kmForLookup !== null && input.getSurfaceAtKm
        ? input.getSurfaceAtKm(kmForLookup)
        : { roadClass: 'unclassified', surface: 'gravel', tracktype: 'grade2' };

    let empSeg: EmpiricalSegmentTuple | null = null;
    if (kmForLookup !== null && input.empiricalSegments && input.empiricalSegments.length > 0) {
      const res = getEmpiricalSegmentWithCursor(input.empiricalSegments, kmForLookup, empCursor);
      empCursor = res.nextIdx;
      empSeg = res.segment;
    }

    if (empSeg && iv.grade > 0.055 && (empSeg[4] >= 0.75 || empSeg[5] >= 0.65)) {
      continue;
    }

    const weather =
      kmForLookup !== null && input.getWeatherAtKmAndTimestamp
        ? input.getWeatherAtKmAndTimestamp(kmForLookup, iv.midTs, iv.bearingDeg)
        : null;

    const headwindMs = weather?.headwindMs ?? 0;
    const rainMmH = weather?.rainMmH ?? 0;
    const soilMoisture = weather?.soilMoisture ?? 0;
    const apparentTempC = weather?.apparentTempC;

    let crr = computeWetAdjustedCrr(
      computeSurfaceCrr(surf.surface, surf.tracktype, surf.roadClass),
      surf.surface,
      rainMmH,
      soilMoisture
    );
    if (empSeg && empSeg[10] >= 10) {
      crr = computeEmpiricalWetCrr(empSeg[2], surf.surface, empSeg[8], rainMmH, soilMoisture);
    }

    const rho = barometricAirDensity(iv.midEleM);
    const mechWatts = computePowerNeededForSpeed(
      iv.speedKmh,
      iv.grade,
      crr,
      massKg,
      DEFAULT_CDA,
      rho,
      ETA,
      headwindMs
    );

    if (mechWatts <= MIN_COASTING_POWER_W) {
      continue;
    }

    // Symmetrically remove multipliers that PacingSimulationService re-applies forward
    const empModel = input.empiricalModel;
    const rideDay =
      kmForLookup !== null && input.getRideDayAtKm
        ? Math.max(1, input.getRideDayAtKm(kmForLookup))
        : (input.baseRideDay ?? 1) + cumulativeMovingSec / 3600 / 14;
    const effortMult = empModel ? interpolateEffortMultiplier(empModel, iv.grade * 100) : 1.0;
    const altMult = empModel ? interpolateAltitudeMultiplier(empModel, iv.midEleM, rideDay) : 1.0;
    const heatMult = computeHeatDeratingMultiplier(apparentTempC);
    const totalMult = Math.max(0.25, effortMult * altMult * heatMult);

    const normWatts = Math.max(35, Math.min(500, mechWatts / totalMult));
    const accMult = iv.avgAccuracyM <= 15 ? 1.0 : iv.avgAccuracyM <= 30 ? 0.8 : 0.5;
    const ageMs = Math.max(0, nowMs - iv.midTs);

    // Up-weight climbs where gravity dominates aerodynamic/wind error; down-weight windy flats.
    const terrainSignalMult =
      iv.grade >= 0.03
        ? 1.35
        : iv.grade >= 0.015
          ? 1.15
          : Math.abs(iv.grade) < 0.015
            ? Math.abs(headwindMs) >= 5
              ? 0.55
              : Math.abs(headwindMs) >= 3
                ? 0.75
                : 0.90
            : 0.90;

    const sample: PowerSample = {
      midTs: iv.midTs,
      dtSec: iv.dtSec,
      mechWatts,
      normWatts,
      recencyWeight: iv.dtSec * accMult * terrainSignalMult * Math.exp(-ageMs / tauRecentMs),
      priorWeight: iv.dtSec * accMult * terrainSignalMult * Math.exp(-ageMs / tauPriorMs)
    };

    if (iv.midTs >= windowCutoffMs) {
      recentSamples.push(sample);
    } else {
      priorSamples.push(sample);
    }
  }

  const movingHours24h = Math.round((cumulativeMovingSec / 3600) * 100) / 100;
  const recentMovingMin = recentSamples.reduce((s, x) => s + x.dtSec, 0) / 60;
  const priorMovingMin = priorSamples.reduce((s, x) => s + x.dtSec, 0) / 60;

  const recentNorm = weightedRobustMean(recentSamples.map((s) => ({ val: s.normWatts, w: s.recencyWeight })));
  const recentMech = weightedRobustMean(recentSamples.map((s) => ({ val: s.mechWatts, w: s.recencyWeight })));
  const priorNorm = weightedRobustMean(priorSamples.map((s) => ({ val: s.normWatts, w: s.priorWeight })));
  const newestPriorTs = priorSamples.length > 0 ? priorSamples[priorSamples.length - 1].midTs : null;

  let watts = fallbackWatts;
  let confidence: SmartPowerConfidence = 'insufficient';
  let usingFallback = true;

  if (recentNorm !== null && recentMovingMin >= 20) {
    watts = Math.round(recentNorm);
    usingFallback = false;
    confidence = recentMovingMin >= Math.min(35, windowMinutes * 0.58) ? 'high' : 'medium';
  } else if (recentNorm !== null && recentMovingMin >= 5) {
    // Bayesian shrinkage toward earlier 24h baseline (or fallback baseline) right after stops/descents
    const anchor = priorNorm !== null && priorMovingMin >= 15 ? priorNorm : fallbackWatts;
    const alpha = recentMovingMin / 20;
    watts = Math.round(alpha * recentNorm + (1 - alpha) * anchor);
    usingFallback = false;
    confidence = recentMovingMin >= 10 ? 'medium' : 'low';
  } else if (
    priorNorm !== null &&
    priorMovingMin >= 15 &&
    newestPriorTs !== null &&
    nowMs - newestPriorTs <= PRIOR_HOLD_MAX_AGE_MS
  ) {
    // Hold recent-day fatigued output across town stops or prolonged descents (<4h old)
    watts = Math.round(priorNorm);
    usingFallback = false;
    confidence = 'low';
  }

  watts = Math.max(40, Math.min(450, watts));

  let trendDeltaWatts: number | null = null;
  if (recentNorm !== null && recentMovingMin >= 10 && priorNorm !== null && priorMovingMin >= 30) {
    trendDeltaWatts = Math.round(recentNorm - priorNorm);
  }

  return {
    watts,
    confidence,
    usingFallback,
    windowMinutes,
    movingMinutesUsed: Math.round(recentMovingMin * 10) / 10,
    movingHours24h,
    sampleCount: recentSamples.length,
    pointCount24h: validPoints.length,
    rawMechanicalWatts: recentMech !== null ? Math.round(recentMech) : null,
    trendDeltaWatts,
    lastPointTimestamp
  };
}
