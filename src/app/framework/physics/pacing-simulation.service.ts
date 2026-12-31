import { Injectable, inject } from '@angular/core';
import { SettingsService } from '../settings/settings.service';
import { TerrainProfileService } from './terrain-profile.service';
import {
  RouteSegment,
  ClimbPhysicsStats,
  SimulationContext
} from '../../data/models/physics.model';
import {
  EmpiricalSimulationConfig,
  WeatherGridPoint,
  WeatherPhysicsConditions,
  WeatherPhysicsLookup,
  simulateRouteSegmentsCore
} from '../../data/math/pacing-simulation-core';
import { PaceMode } from '../../data/models/settings.model';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';

export type { EmpiricalSimulationConfig, WeatherGridPoint, WeatherPhysicsConditions, WeatherPhysicsLookup };

export interface PacingSimulationOptions {
  weatherLookup?: WeatherPhysicsLookup | null;
  weatherGrid?: ReadonlyArray<WeatherGridPoint> | null;
  fatigueDriftEnabled?: boolean;
  consumableMassDepletionKg?: number;
  paceCalibrationFactor?: number;
  empirical?: EmpiricalSimulationConfig | null;
}

@Injectable({
  providedIn: 'root'
})
export class PacingSimulationService {
  private readonly settings = inject(SettingsService);
  private readonly terrain = inject(TerrainProfileService);

  getSimulationContext(override?: Partial<SimulationContext>): SimulationContext {
    const defaultWatts =
      typeof this.settings.effectivePowerWatts === 'function'
        ? this.settings.effectivePowerWatts()
        : this.settings.riderPowerWatts();
    const pcEnabled =
      typeof this.settings.personalCalibrationEnabled === 'function'
        ? this.settings.personalCalibrationEnabled()
        : false;
    const pc =
      pcEnabled && typeof this.settings.personalCalibration === 'function'
        ? this.settings.personalCalibration()
        : null;
    const paceMode = override?.paceMode ?? this.settings.paceMode();
    const fatigueDefault =
      typeof this.settings.fatigueDriftEnabled === 'function'
        ? this.settings.fatigueDriftEnabled() && paceMode === 'power'
        : false;

    return {
      powerWatts: override?.powerWatts ?? defaultWatts,
      paceMode,
      climbSurgePercent: override?.climbSurgePercent ?? this.settings.climbSurgePercent(),
      climbSurgeDurationMinutes: override?.climbSurgeDurationMinutes ?? this.settings.climbSurgeDurationMinutes(),
      hikeBikeThresholdKmh: override?.hikeBikeThresholdKmh ?? this.settings.hikeBikeThresholdKmh(),
      hikeBikeBaseSpeedKmh: override?.hikeBikeBaseSpeedKmh ?? this.settings.hikeBikeBaseSpeedKmh(),
      totalSystemMassKg: override?.totalSystemMassKg ?? this.settings.totalSystemMassKg(),
      flatSpeedKmh: override?.flatSpeedKmh ?? this.settings.avgSpeedMph() * KM_PER_MILE,
      cdaM2: override?.cdaM2 ?? pc?.cdaM2,
      descentSkillFactor: override?.descentSkillFactor ?? pc?.descentSkillFactor,
      hikeSpeedFactor: override?.hikeSpeedFactor ?? pc?.hikeSpeedFactor,
      fatigueDriftEnabled: override?.fatigueDriftEnabled ?? fatigueDefault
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

    const smoothedElevations =
      typeof this.terrain.getSmoothedElevations === 'function'
        ? this.terrain.getSmoothedElevations()
        : [];
    const ctx = this.getSimulationContext(customContext);
    const rawCalibration = options?.paceCalibrationFactor ?? this.settings.paceCalibrationFactor();

    return simulateRouteSegmentsCore({
      trackPoints: pts,
      smoothedElevations,
      surfaceIntervals: this.terrain.surfaceIntervals(),
      startKm,
      maxDistanceKm,
      context: ctx,
      calibration: rawCalibration,
      fatigueDriftEnabled: options?.fatigueDriftEnabled ?? ctx.fatigueDriftEnabled,
      consumableMassDepletionKg: options?.consumableMassDepletionKg,
      empirical: options?.empirical ?? null,
      weatherLookup: options?.weatherLookup ?? null,
      weatherGrid: options?.weatherGrid ?? null
    });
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

    // Yield once before running the pure core so UI updates stay responsive
    void chunkSize;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (cancelToken.cancelled) return [];

    return this.simulateSegments(startKm, maxDistanceKm, customContext, options);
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
