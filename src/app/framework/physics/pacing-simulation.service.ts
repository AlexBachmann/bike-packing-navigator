import { Injectable, inject } from '@angular/core';
import { SettingsService } from '../settings/settings.service';
import { CyclingPhysicsEngine, STEP_METERS, barometricAirDensity } from './cycling-physics.engine';
import { TerrainProfileService, TrackPointTuple } from './terrain-profile.service';
import {
  RouteSegment,
  SimulationMode,
  SurfaceInterval,
  ClimbPhysicsStats,
  SimulationContext
} from '../../data/models/physics.model';
import {
  EmpiricalPhysicsModel,
  EmpiricalSegmentTuple
} from '../../data/models/empirical.model';
import {
  getEmpiricalSegmentWithCursor,
  interpolateAltitudeMultiplier,
  interpolateEffortMultiplier,
  interpolateFatigueMultiplier
} from '../../data/math/empirical-math';
import {
  computeEmpiricalWetCrr
} from '../../data/math/physics-constants';
import { PaceMode, isPhysicsPaceMode } from '../../data/models/settings.model';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { calculateBearing } from '../../data/math/geo-math';

export interface WeatherPhysicsConditions {
  headwindMs?: number;       // positive = opposing headwind (m/s)
  rainMmH?: number;          // precipitation mm/h
  soilMoisture?: number;     // 0..1 volumetric fraction
  apparentTempC?: number;    // apparent temperature C
}

export type WeatherPhysicsLookup = (
  routeKm: number,
  etaSeconds: number,
  travelBearingDeg: number
) => WeatherPhysicsConditions | null;

export interface EmpiricalSimulationConfig {
  physicsModel: EmpiricalPhysicsModel;
  segments: EmpiricalSegmentTuple[];
  startRideDay?: number;
}

export interface PacingSimulationOptions {
  weatherLookup?: WeatherPhysicsLookup | null;
  fatigueDriftEnabled?: boolean;
  consumableMassDepletionKg?: number;
  paceCalibrationFactor?: number;
  empirical?: EmpiricalSimulationConfig | null;
}

interface SimulationStepState {
  eleCursor: number;
  surfCursor: number;
  empiricalCursor: number;
  prevEle: number;
  climbSurgeElapsedSec: number;
  inCooloff: boolean;
  cooloffElapsedSec: number;
  cumulativeDistanceKm: number;
  cumulativeSeconds: number;
}

@Injectable({
  providedIn: 'root'
})
export class PacingSimulationService {
  private readonly settings = inject(SettingsService);
  private readonly physics = inject(CyclingPhysicsEngine);
  private readonly terrain = inject(TerrainProfileService);

  getSimulationContext(override?: Partial<SimulationContext>): SimulationContext {
    const defaultWatts =
      typeof this.settings.effectivePowerWatts === 'function'
        ? this.settings.effectivePowerWatts()
        : this.settings.riderPowerWatts();
    return {
      powerWatts: override?.powerWatts ?? defaultWatts,
      paceMode: override?.paceMode ?? this.settings.paceMode(),
      climbSurgePercent: override?.climbSurgePercent ?? this.settings.climbSurgePercent(),
      climbSurgeDurationMinutes: override?.climbSurgeDurationMinutes ?? this.settings.climbSurgeDurationMinutes(),
      hikeBikeThresholdKmh: override?.hikeBikeThresholdKmh ?? this.settings.hikeBikeThresholdKmh(),
      hikeBikeBaseSpeedKmh: override?.hikeBikeBaseSpeedKmh ?? this.settings.hikeBikeBaseSpeedKmh(),
      totalSystemMassKg: override?.totalSystemMassKg ?? this.settings.totalSystemMassKg(),
      flatSpeedKmh: override?.flatSpeedKmh ?? this.settings.avgSpeedMph() * KM_PER_MILE
    };
  }

  simulateSegments(
    startKm: number,
    maxDistanceKm: number,
    customContext?: Partial<SimulationContext>,
    options?: PacingSimulationOptions
  ): RouteSegment[] {
    const pts = this.terrain.trackPoints();
    if (!pts.length) {
      return [];
    }

    const maxRouteKm = pts[pts.length - 1][3];
    if (startKm >= maxRouteKm || maxDistanceKm <= 0) {
      return [];
    }

    const intervals = this.terrain.surfaceIntervals();
    const ctx = this.getSimulationContext(customContext);
    const stepKm = STEP_METERS / 1000;
    const distanceToSimulate = Math.min(maxDistanceKm, maxRouteKm - startKm);
    const totalSteps = Math.max(1, Math.ceil(distanceToSimulate / stepKm));

    const state = this.createInitialState(pts, startKm);
    const segments: RouteSegment[] = [];

    const maxSurgePower = Math.round(ctx.powerWatts * (1 + ctx.climbSurgePercent / 100));
    const maxSurgeDurationSec = ctx.climbSurgeDurationMinutes * 60;
    const cooloffLimitSec = 15 * 60;
    const rawCalibration = options?.paceCalibrationFactor ?? this.settings.paceCalibrationFactor();
    const calibration = Number.isFinite(rawCalibration)
      ? Math.max(0.6, Math.min(1.5, rawCalibration))
      : 1.0;

    for (let i = 0; i < totalSteps; i++) {
      segments.push(
        this.simulateStep(
          i,
          startKm,
          stepKm,
          maxRouteKm,
          state,
          ctx,
          pts,
          intervals,
          maxSurgePower,
          maxSurgeDurationSec,
          cooloffLimitSec,
          calibration,
          options
        )
      );
    }

    return segments;
  }

  async runSimulationAsync(
    startKm: number,
    maxDistanceKm: number,
    cancelToken: { cancelled: boolean },
    chunkSize: number = 10000,
    customContext?: Partial<SimulationContext>,
    options?: PacingSimulationOptions
  ): Promise<RouteSegment[]> {
    const pts = this.terrain.trackPoints();
    if (!pts.length) {
      return [];
    }

    const maxRouteKm = pts[pts.length - 1][3];
    if (startKm >= maxRouteKm || maxDistanceKm <= 0) {
      return [];
    }

    const intervals = this.terrain.surfaceIntervals();
    const ctx = this.getSimulationContext(customContext);
    const stepKm = STEP_METERS / 1000;
    const distanceToSimulate = Math.min(maxDistanceKm, maxRouteKm - startKm);
    const totalSteps = Math.max(1, Math.ceil(distanceToSimulate / stepKm));

    const state = this.createInitialState(pts, startKm);
    const segments: RouteSegment[] = [];

    const maxSurgePower = Math.round(ctx.powerWatts * (1 + ctx.climbSurgePercent / 100));
    const maxSurgeDurationSec = ctx.climbSurgeDurationMinutes * 60;
    const cooloffLimitSec = 15 * 60;
    const rawCalibration = options?.paceCalibrationFactor ?? this.settings.paceCalibrationFactor();
    const calibration = Number.isFinite(rawCalibration)
      ? Math.max(0.6, Math.min(1.5, rawCalibration))
      : 1.0;

    for (let i = 0; i < totalSteps; i++) {
      if (i > 0 && i % chunkSize === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (cancelToken.cancelled) return [];
      }

      segments.push(
        this.simulateStep(
          i,
          startKm,
          stepKm,
          maxRouteKm,
          state,
          ctx,
          pts,
          intervals,
          maxSurgePower,
          maxSurgeDurationSec,
          cooloffLimitSec,
          calibration,
          options
        )
      );
    }

    return segments;
  }

  private createInitialState(pts: TrackPointTuple[], startKm: number): SimulationStepState {
    return {
      eleCursor: 0,
      surfCursor: 0,
      empiricalCursor: 0,
      prevEle: pts.length ? this.terrain.getSmoothedElevationAtKm(startKm) : 0,
      climbSurgeElapsedSec: 0,
      inCooloff: false,
      cooloffElapsedSec: 0,
      cumulativeDistanceKm: 0,
      cumulativeSeconds: 0
    };
  }

  private simulateStep(
    i: number,
    startKm: number,
    stepKm: number,
    maxRouteKm: number,
    state: SimulationStepState,
    ctx: SimulationContext,
    pts: TrackPointTuple[],
    intervals: SurfaceInterval[],
    maxSurgePower: number,
    maxSurgeDurationSec: number,
    cooloffLimitSec: number,
    calibration: number,
    options?: PacingSimulationOptions
  ): RouteSegment {
    const segStartKm = startKm + i * stepKm;
    const segEndKm = segStartKm + stepKm;

    const { ele: endEle, nextIdx: nextEleIdx } = this.terrain.getSmoothedElevationWithCursor(
      pts,
      segEndKm,
      state.eleCursor
    );
    state.eleCursor = nextEleIdx;
    const startEle = state.prevEle;
    state.prevEle = endEle;

    const eleDelta = endEle - startEle;
    const grade = eleDelta / STEP_METERS;
    const avgEleM = 0.5 * (startEle + endEle);
    const rho = barometricAirDensity(avgEleM);

    const { roadClass, surface, tracktype, nextIdx: nextSurfIdx } = this.terrain.getSurfaceWithCursor(
      intervals,
      segStartKm,
      state.surfCursor
    );
    state.surfCursor = nextSurfIdx;

    let headwindMs = 0;
    let rainMmH = 0;
    let soilMoisture = 0;
    let apparentTempC: number | undefined;

    if (options?.weatherLookup) {
      const idxA = Math.max(0, Math.min(pts.length - 1, nextEleIdx));
      const idxB = Math.min(pts.length - 1, idxA + 1);
      const bearing =
        idxB > idxA
          ? calculateBearing(pts[idxA][0], pts[idxA][1], pts[idxB][0], pts[idxB][1])
          : 0;
      const cond = options.weatherLookup(segStartKm, state.cumulativeSeconds, bearing);
      if (cond) {
        headwindMs = Number.isFinite(cond.headwindMs) ? cond.headwindMs! : 0;
        rainMmH = Number.isFinite(cond.rainMmH) ? cond.rainMmH! : 0;
        soilMoisture = Number.isFinite(cond.soilMoisture) ? cond.soilMoisture! : 0;
        apparentTempC = cond.apparentTempC;
      }
    }

    const isPhysics = isPhysicsPaceMode(ctx.paceMode);
    const empCfg = options?.empirical && isPhysics ? options.empirical : null;
    let empSeg: EmpiricalSegmentTuple | null = null;
    if (empCfg && empCfg.segments.length > 0) {
      const empRes = getEmpiricalSegmentWithCursor(empCfg.segments, segStartKm, state.empiricalCursor);
      state.empiricalCursor = empRes.nextIdx;
      empSeg = empRes.segment;
    }

    const osmCrr = this.terrain.getWetAdjustedCrr(surface, tracktype, roadClass, rainMmH, soilMoisture);
    let crr = osmCrr;
    if (empSeg && empSeg[10] >= 10) {
      crr = computeEmpiricalWetCrr(empSeg[2], surface, empSeg[8], rainMmH, soilMoisture);
    }

    let effectiveMassKg = ctx.totalSystemMassKg;
    if (options?.consumableMassDepletionKg && options.consumableMassDepletionKg > 0 && maxRouteKm > 0) {
      const progress = Math.max(0, Math.min(1, segStartKm / maxRouteKm));
      effectiveMassKg = Math.max(40, ctx.totalSystemMassKg - options.consumableMassDepletionKg * progress);
    }

    const rideDay = (empCfg?.startRideDay ?? 1) + state.cumulativeSeconds / 3600 / 14;
    const heatBaseWatts = this.physics.applyHeatDerating(ctx.powerWatts, apparentTempC);
    let baseWatts = heatBaseWatts;
    if (empCfg) {
      baseWatts *= interpolateEffortMultiplier(empCfg.physicsModel, grade * 100);
      baseWatts *= interpolateAltitudeMultiplier(empCfg.physicsModel, avgEleM, rideDay);
    }
    if (options?.fatigueDriftEnabled) {
      baseWatts = empCfg
        ? baseWatts * interpolateFatigueMultiplier(empCfg.physicsModel, state.cumulativeSeconds / 3600)
        : this.physics.applyFatigueDrift(baseWatts, state.cumulativeSeconds / 3600);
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
      if (state.inCooloff && grade <= 0.001) {
        state.inCooloff = false;
        state.cooloffElapsedSec = 0;
        state.climbSurgeElapsedSec = 0;
      }

      if (state.inCooloff) {
        mode = 'hike_a_bike';
        effectivePowerWatts = 0;
        speedKmh = this.physics.calculateHikeSpeed(grade, tracktype, effectiveMassKg, ctx.hikeBikeBaseSpeedKmh);
        const duration = STEP_METERS / (speedKmh / 3.6);
        state.cooloffElapsedSec += duration;

        if (state.cooloffElapsedSec >= cooloffLimitSec) {
          state.inCooloff = false;
          state.cooloffElapsedSec = 0;
          state.climbSurgeElapsedSec = 0;
        }
      } else {
        const normalSpeed = this.physics.solveRidingSpeed(
          baseWatts,
          grade,
          crr,
          effectiveMassKg,
          undefined,
          rho,
          undefined,
          headwindMs,
          undefined,
          osmCrr
        );

        if (normalSpeed >= ctx.hikeBikeThresholdKmh || grade <= 0.015) {
          mode = 'riding';
          effectivePowerWatts = Math.round(baseWatts);
          speedKmh = normalSpeed;

          if (grade <= 0.02 && state.climbSurgeElapsedSec > 0) {
            const segDur = STEP_METERS / (speedKmh / 3.6);
            state.climbSurgeElapsedSec = Math.max(0, state.climbSurgeElapsedSec - segDur * 0.5);
          }
        } else {
          const neededPower = this.physics.powerNeededForSpeed(
            ctx.hikeBikeThresholdKmh,
            grade,
            crr,
            effectiveMassKg,
            undefined,
            rho,
            undefined,
            headwindMs
          );

          if (neededPower <= effectiveMaxSurgeWatts && state.climbSurgeElapsedSec < maxSurgeDurationSec) {
            mode = 'climb_surge';
            effectivePowerWatts = Math.round(Math.min(effectiveMaxSurgeWatts, neededPower));
            speedKmh = ctx.hikeBikeThresholdKmh;

            const segDur = STEP_METERS / (speedKmh / 3.6);
            state.climbSurgeElapsedSec += segDur;

            if (state.climbSurgeElapsedSec >= maxSurgeDurationSec) {
              state.inCooloff = true;
              state.cooloffElapsedSec = 0;
            }
          } else {
            mode = 'hike_a_bike';
            effectivePowerWatts = 0;
            speedKmh = this.physics.calculateHikeSpeed(grade, tracktype, effectiveMassKg, ctx.hikeBikeBaseSpeedKmh);

            if (state.climbSurgeElapsedSec >= maxSurgeDurationSec) {
              state.inCooloff = true;
              state.cooloffElapsedSec = 0;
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
        const scaledFloor = Math.max(0.8, habFloorKmh * habTierScale);
        speedKmh = Math.min(speedKmh, scaledFloor);
      } else if (grade < -0.025 && descentCapKmh !== null) {
        const descTierScale = Math.max(
          0.82,
          Math.min(1.18, 0.82 + ((ctx.powerWatts - 80) / 100) * 0.26)
        );
        const scaledCap = Math.max(5.0, descentCapKmh * descTierScale);
        if (speedKmh > scaledCap) {
          speedKmh = scaledCap;
        }
      }
    }

    if (calibration !== 1.0) {
      speedKmh = Math.max(0.5, speedKmh * calibration);
    }

    const durationSeconds = STEP_METERS / Math.max(0.1, speedKmh / 3.6);
    state.cumulativeDistanceKm += stepKm;
    state.cumulativeSeconds += durationSeconds;

    return {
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
      climbSurgeElapsedSec: Math.round(state.climbSurgeElapsedSec),
      inCooloff: state.inCooloff,
      cooloffElapsedSec: Math.round(state.cooloffElapsedSec),
      cumulativeDistanceKm: Math.round(state.cumulativeDistanceKm * 100) / 100,
      cumulativeSeconds: Math.round(state.cumulativeSeconds)
    };
  }

  /**
   * Binary search over simulated segments to retrieve cumulative duration in seconds at routeKm.
   * Returns 0 when `routeKm <= segments[0].startKm` to prevent negative duration results.
   */
  queryCumulativeSeconds(segments: RouteSegment[], routeKm: number): number {
    if (!segments.length) return 0;
    if (routeKm <= segments[0].startKm) return 0;

    let low = 0;
    let high = segments.length - 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const seg = segments[mid];
      if (seg.endKm >= routeKm) {
        if (mid === 0 || segments[mid - 1].endKm < routeKm) {
          const prevDist = mid === 0 ? seg.startKm : segments[mid - 1].endKm;
          const prevSec = mid === 0 ? 0 : segments[mid - 1].cumulativeSeconds;
          const segDist = seg.endKm - prevDist;
          const ratio = segDist > 0 ? Math.max(0, (routeKm - prevDist) / segDist) : 1;
          return prevSec + ratio * seg.durationSeconds;
        }
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    return segments[segments.length - 1].cumulativeSeconds;
  }

  calculateEtaSeconds(
    startMile: number,
    targetMile: number,
    segments: RouteSegment[],
    paceMode: PaceMode = this.settings.paceMode(),
    avgSpeedMph: number = this.settings.avgSpeedMph()
  ): number {
    const distanceMiles = Math.max(0, targetMile - startMile);
    if (distanceMiles <= 0.001) return 0;

    if (paceMode === 'speed') {
      const speed = Math.max(1.0, avgSpeedMph);
      return (distanceMiles / speed) * 3600;
    }

    const startKm = startMile * KM_PER_MILE;
    const targetKm = targetMile * KM_PER_MILE;

    if (segments.length > 0) {
      const startsBefore = segments[0].startKm <= startKm + 0.1;
      const coversEnd = segments[segments.length - 1].endKm >= targetKm - 0.1;
      if (startsBefore && coversEnd) {
        const tStart = this.queryCumulativeSeconds(segments, startKm);
        const tEnd = this.queryCumulativeSeconds(segments, targetKm);
        const diff = Math.max(0, tEnd - tStart);
        if (diff > 0) return diff;
      }
    }

    return (distanceMiles / Math.max(1.0, avgSpeedMph)) * 3600;
  }

  getClimbPhysicsStats(
    startMile: number,
    endMile: number,
    segments: RouteSegment[],
    paceMode: PaceMode = this.settings.paceMode(),
    avgSpeedMph: number = this.settings.avgSpeedMph()
  ): ClimbPhysicsStats {
    const distanceMiles = Math.max(0, endMile - startMile);
    if (distanceMiles <= 0.001) {
      return {
        estimatedSeconds: 0,
        hikeBikeDistanceKm: 0,
        hikeBikeDistanceMiles: 0,
        hikeBikeDistanceMeters: 0,
        hikeBikeSeconds: 0
      };
    }

    if (paceMode === 'speed') {
      const speed = Math.max(1.0, avgSpeedMph);
      const estimatedSeconds = Math.round((distanceMiles / speed) * 3600);
      return {
        estimatedSeconds,
        hikeBikeDistanceKm: 0,
        hikeBikeDistanceMiles: 0,
        hikeBikeDistanceMeters: 0,
        hikeBikeSeconds: 0
      };
    }

    const startKm = startMile * KM_PER_MILE;
    const endKm = endMile * KM_PER_MILE;

    if (!segments.length) {
      const speed = Math.max(1.0, avgSpeedMph);
      const estimatedSeconds = Math.round((distanceMiles / speed) * 3600);
      return {
        estimatedSeconds,
        hikeBikeDistanceKm: 0,
        hikeBikeDistanceMiles: 0,
        hikeBikeDistanceMeters: 0,
        hikeBikeSeconds: 0
      };
    }

    let low = 0;
    let high = segments.length - 1;
    let startIdx = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (segments[mid].endKm >= startKm) {
        startIdx = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    let estimatedSeconds = 0;
    let hikeBikeDistanceMeters = 0;
    let hikeBikeSeconds = 0;

    for (let i = startIdx; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.startKm >= endKm) break;

      const segEffectiveStart = Math.max(startKm, seg.startKm);
      const segEffectiveEnd = Math.min(endKm, seg.endKm);
      const segLenKm = seg.lengthMeters / 1000;
      const frac = segLenKm > 0.0001 ? Math.max(0, Math.min(1, (segEffectiveEnd - segEffectiveStart) / segLenKm)) : 1;

      const dur = seg.durationSeconds * frac;
      estimatedSeconds += dur;

      if (seg.mode === 'hike_a_bike') {
        hikeBikeDistanceMeters += seg.lengthMeters * frac;
        hikeBikeSeconds += dur;
      }
    }

    const hikeBikeDistanceKm = Math.round((hikeBikeDistanceMeters / 1000) * 10) / 10;
    const hikeBikeDistanceMiles = Math.round(hikeBikeDistanceKm * MILES_PER_KM * 10) / 10;

    return {
      estimatedSeconds: Math.round(estimatedSeconds),
      hikeBikeDistanceKm,
      hikeBikeDistanceMiles,
      hikeBikeDistanceMeters: Math.round(hikeBikeDistanceMeters),
      hikeBikeSeconds: Math.round(hikeBikeSeconds)
    };
  }
}
