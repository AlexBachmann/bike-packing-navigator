/**
 * Pure closed-loop personal calibration learning from rolling GPS telemetry.
 * Fits rider-specific CdA (fast flats), descending skill factor (steep descents),
 * and hike-a-bike speed factor (unrideable/pushing steep pitches) via conservative EMA.
 * Zero Angular DI, zero browser globals.
 */

import { getEmpiricalSegmentWithCursor } from './empirical-math';
import {
  barometricAirDensity,
  computeEmpiricalWetCrr,
  computeSurfaceCrr,
  computeWetAdjustedCrr,
  ETA,
  G
} from './physics-constants';
import { buildMovingMacroIntervals } from './smart-power-math';
import type { EmpiricalSegmentTuple } from '../models/empirical.model';
import {
  DEFAULT_PERSONAL_CALIBRATION,
  type PersonalCalibrationProfile
} from '../models/settings.model';
import type { RollingTelemetryPoint } from '../models/telemetry.model';

export interface PersonalCalibrationWeather {
  headwindMs?: number;
  rainMmH?: number;
  soilMoisture?: number;
}

export interface UpdatePersonalCalibrationInput {
  current: PersonalCalibrationProfile;
  points: ReadonlyArray<RollingTelemetryPoint>;
  referencePowerWatts: number;
  totalSystemMassKg: number;
  hikeBikeBaseSpeedKmh: number;
  nowMs?: number;
  activeRouteId?: string | null;
  empiricalSegments?: ReadonlyArray<EmpiricalSegmentTuple> | null;
  getSurfaceAtKm?: (km: number) => { roadClass: string; surface: string; tracktype: string };
  getElevationAtKm?: (km: number) => number;
  getWeatherAtKmAndTimestamp?: (
    routeKm: number,
    timestampMs: number,
    travelBearingDeg: number
  ) => PersonalCalibrationWeather | null;
}

const CDA_MIN = 0.32;
const CDA_MAX = 0.68;
const DESCENT_MIN = 0.75;
const DESCENT_MAX = 1.30;
const HIKE_MIN = 0.75;
const HIKE_MAX = 1.35;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function maxSafeDescentSpeedBase(grade: number, crr: number): number {
  let maxSpd: number;
  if (crr <= 0.008) maxSpd = 62.0;
  else if (crr <= 0.016) maxSpd = 45.0;
  else if (crr <= 0.024) maxSpd = 38.0;
  else if (crr <= 0.035) maxSpd = 28.0;
  else maxSpd = 22.0;
  if (grade < -0.10) maxSpd *= 0.85;
  return maxSpd;
}

function expectedHikeSpeedBase(grade: number, tracktype: string, baseSpeedKmh: number): number {
  const positiveGrade = Math.max(0, grade);
  const gradeFactor = 1 / (1 + 3 * positiveGrade);
  const tt = (tracktype || '').toLowerCase();
  const firmness =
    tt === 'grade1'
      ? 1.00
      : tt === 'grade2'
        ? 0.96
        : tt === 'grade3'
          ? 0.90
          : tt === 'grade4'
            ? 0.82
            : tt === 'grade5'
              ? 0.72
              : 0.95;
  return Math.max(1.2, baseSpeedKmh * gradeFactor * firmness);
}

/**
 * Conservatively updates `PersonalCalibrationProfile` from recent moving telemetry.
 * Returns the original profile unchanged if fewer than 8 usable observations appear per bucket.
 */
export function updatePersonalCalibration(
  input: UpdatePersonalCalibrationInput
): PersonalCalibrationProfile {
  const nowMs = input.nowMs ?? Date.now();
  const cur: PersonalCalibrationProfile = {
    cdaM2: Number.isFinite(input.current.cdaM2) ? clamp(input.current.cdaM2, CDA_MIN, CDA_MAX) : DEFAULT_PERSONAL_CALIBRATION.cdaM2,
    descentSkillFactor: Number.isFinite(input.current.descentSkillFactor)
      ? clamp(input.current.descentSkillFactor, DESCENT_MIN, DESCENT_MAX)
      : DEFAULT_PERSONAL_CALIBRATION.descentSkillFactor,
    hikeSpeedFactor: Number.isFinite(input.current.hikeSpeedFactor)
      ? clamp(input.current.hikeSpeedFactor, HIKE_MIN, HIKE_MAX)
      : DEFAULT_PERSONAL_CALIBRATION.hikeSpeedFactor,
    cdaSamples: Math.max(0, Math.round(input.current.cdaSamples || 0)),
    descentSamples: Math.max(0, Math.round(input.current.descentSamples || 0)),
    hikeSamples: Math.max(0, Math.round(input.current.hikeSamples || 0)),
    updatedAtMs: input.current.updatedAtMs ?? null
  };

  if (!input.points || input.points.length < 8) {
    return cur;
  }

  const macro = buildMovingMacroIntervals(
    input.points,
    nowMs,
    input.activeRouteId,
    input.getElevationAtKm
  );
  if (!macro.length) {
    return cur;
  }

  const massKg = Math.max(40, Number.isFinite(input.totalSystemMassKg) ? input.totalSystemMassKg : 90);
  const refWatts = Math.max(50, Math.min(450, Number.isFinite(input.referencePowerWatts) ? input.referencePowerWatts : 120));
  const baseHike = Math.max(1.5, Math.min(8.0, Number.isFinite(input.hikeBikeBaseSpeedKmh) ? input.hikeBikeBaseSpeedKmh : 4.0));

  const cdaObs: number[] = [];
  const descentObs: number[] = [];
  const hikeObs: number[] = [];
  let empCursor = 0;

  for (const iv of macro) {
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

    const weather =
      kmForLookup !== null && input.getWeatherAtKmAndTimestamp
        ? input.getWeatherAtKmAndTimestamp(kmForLookup, iv.midTs, iv.bearingDeg)
        : null;
    const headwindMs = weather?.headwindMs ?? 0;
    const rainMmH = weather?.rainMmH ?? 0;
    const soilMoisture = weather?.soilMoisture ?? 0;

    let crr = computeWetAdjustedCrr(
      computeSurfaceCrr(surf.surface, surf.tracktype, surf.roadClass),
      surf.surface,
      rainMmH,
      soilMoisture
    );
    if (empSeg && empSeg[10] >= 10) {
      crr = computeEmpiricalWetCrr(empSeg[2], surf.surface, empSeg[8], rainMmH, soilMoisture);
    }

    // 1. CdA observation on calm flat fast segments (|grade| < 1.5%, speed >= 20 km/h)
    if (Math.abs(iv.grade) < 0.015 && iv.speedKmh >= 20 && Math.abs(headwindMs) < 3.0) {
      const v = iv.speedKmh / 3.6;
      const vRel = Math.max(2.0, v + headwindMs);
      const theta = Math.atan(iv.grade);
      const pRoll = massKg * G * (Math.sin(theta) + crr * Math.cos(theta)) * v;
      const pAero = refWatts * ETA - pRoll;
      const rho = barometricAirDensity(iv.midEleM);
      if (pAero > 20) {
        const estCda = pAero / (0.5 * rho * vRel * vRel * v);
        if (Number.isFinite(estCda) && estCda >= 0.25 && estCda <= 0.85) {
          cdaObs.push(clamp(estCda, CDA_MIN, CDA_MAX));
        }
      }
    }

    // 2. Descent skill ratio on sustained descents (grade <= -4%, speed >= 10 km/h)
    if (iv.grade <= -0.04 && iv.speedKmh >= 10) {
      const empCap = empSeg && empSeg[10] >= 10 && empSeg[3] > 5 ? empSeg[3] : Infinity;
      const baseCap = Math.min(maxSafeDescentSpeedBase(iv.grade, crr), empCap);
      if (baseCap >= 12) {
        const ratio = iv.speedKmh / baseCap;
        if (Number.isFinite(ratio) && ratio >= 0.55 && ratio <= 1.6) {
          descentObs.push(clamp(ratio, DESCENT_MIN, DESCENT_MAX));
        }
      }
    }

    // 3. Hike-a-bike speed ratio on steep pushing segments
    const isSteepHab =
      (iv.grade >= 0.12 && iv.speedKmh >= 1.5 && iv.speedKmh <= 5.2) ||
      (empSeg !== null && iv.grade > 0.06 && empSeg[4] >= 0.8 && iv.speedKmh >= 1.5 && iv.speedKmh <= 5.5);
    if (isSteepHab) {
      const baseExpected = expectedHikeSpeedBase(iv.grade, surf.tracktype, baseHike);
      const ratio = iv.speedKmh / baseExpected;
      if (Number.isFinite(ratio) && ratio >= 0.5 && ratio <= 1.7) {
        hikeObs.push(clamp(ratio, HIKE_MIN, HIKE_MAX));
      }
    }
  }

  let changed = false;
  let { cdaM2, descentSkillFactor, hikeSpeedFactor, cdaSamples, descentSamples, hikeSamples } = cur;

  if (cdaObs.length >= 3) {
    const med = median(cdaObs);
    if (med !== null) {
      const alpha = Math.min(0.25, cdaObs.length / 40);
      cdaM2 = Math.round(clamp(cdaM2 * (1 - alpha) + med * alpha, CDA_MIN, CDA_MAX) * 1000) / 1000;
      cdaSamples += cdaObs.length;
      changed = true;
    }
  }

  if (descentObs.length >= 3) {
    const med = median(descentObs);
    if (med !== null) {
      const alpha = Math.min(0.25, descentObs.length / 40);
      descentSkillFactor =
        Math.round(clamp(descentSkillFactor * (1 - alpha) + med * alpha, DESCENT_MIN, DESCENT_MAX) * 1000) / 1000;
      descentSamples += descentObs.length;
      changed = true;
    }
  }

  if (hikeObs.length >= 3) {
    const med = median(hikeObs);
    if (med !== null) {
      const alpha = Math.min(0.25, hikeObs.length / 40);
      hikeSpeedFactor =
        Math.round(clamp(hikeSpeedFactor * (1 - alpha) + med * alpha, HIKE_MIN, HIKE_MAX) * 1000) / 1000;
      hikeSamples += hikeObs.length;
      changed = true;
    }
  }

  return {
    cdaM2,
    descentSkillFactor,
    hikeSpeedFactor,
    cdaSamples,
    descentSamples,
    hikeSamples,
    updatedAtMs: changed ? nowMs : cur.updatedAtMs
  };
}
