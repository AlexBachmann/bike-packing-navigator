import { Injectable, OnDestroy, inject, signal, effect, untracked } from '@angular/core';
import { SettingsService } from '../settings/settings.service';
import { isPhysicsPaceMode } from '../../data/models/settings.model';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { CyclingPhysicsEngine } from './cycling-physics.engine';
import { TerrainProfileService, TrackPointTuple } from './terrain-profile.service';
import {
  PacingSimulationService,
  EmpiricalSimulationConfig,
  WeatherGridPoint,
  WeatherPhysicsConditions,
  WeatherPhysicsLookup
} from './pacing-simulation.service';
import {
  RouteSegment,
  SimulationMode,
  SurfaceInterval,
  ClimbPhysicsStats,
  SimulationContext
} from '../../data/models/physics.model';
import {
  computeEtaUncertaintyBand,
  type EtaUncertaintyBand
} from '../../data/math/eta-uncertainty-math';
import { getEmpiricalSegmentWithCursor } from '../../data/math/empirical-math';
import { calculateBearing } from '../../data/math/geo-math';
import { KM_PER_MILE } from '../../data/math/units';

export type {
  SimulationMode,
  RouteSegment,
  SurfaceInterval,
  ClimbPhysicsStats,
  SimulationContext,
  WeatherPhysicsConditions,
  WeatherPhysicsLookup
};

@Injectable({
  providedIn: 'root'
})
export class EtaPhysicsService implements OnDestroy {
  private readonly settings = inject(SettingsService);
  private readonly empirical = inject(EmpiricalDataService);
  private readonly physics = inject(CyclingPhysicsEngine);
  private readonly terrain = inject(TerrainProfileService);
  private readonly pacing = inject(PacingSimulationService);

  readonly surfaceIntervals = this.terrain.surfaceIntervals;
  readonly trackPoints = this.terrain.trackPoints;

  readonly isCalculating = signal<boolean>(false);
  readonly cacheVersion = signal<number>(0);

  readonly totalDistanceKm = this.terrain.totalDistanceKm;

  private cacheKey = '';
  private cachedSegments: RouteSegment[] = [];
  private cachedStartKm = 0;
  private activeCancelToken: { cancelled: boolean } | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private weatherLookup: WeatherPhysicsLookup | null = null;
  private weatherLookupRevision = 0;
  private pendingSmartPowerWatts: number | null = null;
  private committedSmartPowerWatts: number | null = null;
  private inFlightCacheKey: string | null = null;
  private latchedSmartFallback: boolean | null = null;
  private worker: Worker | null = null;
  private workerDisabled = false;
  private workerRouteDataVersion = -1;
  private routeDataVersion = 0;
  private workerRequestSeq = 0;
  private simPowerCache: {
    key: string;
    startKm: number;
    endKm: number;
    segments: RouteSegment[];
  } | null = null;

  constructor() {
    effect(() => {
      this.settings.riderPowerWatts();
      const paceMode = this.settings.paceMode();
      const effectiveWatts =
        typeof this.settings.effectivePowerWatts === 'function'
          ? this.settings.effectivePowerWatts()
          : this.settings.riderPowerWatts();
      const smartEst =
        typeof this.settings.smartPowerEstimate === 'function'
          ? this.settings.smartPowerEstimate()
          : null;
      this.settings.climbSurgePercent();
      this.settings.climbSurgeDurationMinutes();
      this.settings.hikeBikeThresholdKmh();
      this.settings.hikeBikeBaseSpeedKmh();
      this.settings.totalSystemMassKg();
      this.settings.paceCalibrationFactor();
      this.settings.useEmpiricalCalibration();
      if (typeof this.settings.fatigueDriftEnabled === 'function') {
        this.settings.fatigueDriftEnabled();
      }
      if (typeof this.settings.personalCalibrationEnabled === 'function') {
        this.settings.personalCalibrationEnabled();
      }
      if (typeof this.settings.personalCalibration === 'function') {
        this.settings.personalCalibration();
      }
      this.empirical.revision();
      const ptsLen = this.trackPoints().length;
      const surfLen = this.surfaceIntervals().length;

      untracked(() => {
        if (paceMode === 'smart') {
          const fallbackState = smartEst?.usingFallback ?? true;
          const refWatts = this.pendingSmartPowerWatts ?? effectiveWatts;
          const hysteresisW = Math.max(5, Math.round(refWatts * 0.03));
          if (
            this.pendingSmartPowerWatts === null ||
            this.latchedSmartFallback !== fallbackState ||
            Math.abs(effectiveWatts - this.pendingSmartPowerWatts) >= hysteresisW
          ) {
            this.pendingSmartPowerWatts = effectiveWatts;
            this.latchedSmartFallback = fallbackState;
          }
          if (this.committedSmartPowerWatts === null) {
            this.committedSmartPowerWatts = effectiveWatts;
          }
        } else {
          this.pendingSmartPowerWatts = null;
          this.committedSmartPowerWatts = null;
          this.latchedSmartFallback = null;
        }
      });

      if (ptsLen > 0 && surfLen > 0 && isPhysicsPaceMode(paceMode)) {
        const targetKey = this.buildCacheKey(0, this.getTargetSimulationPowerWatts());
        if (targetKey !== this.cacheKey && targetKey !== this.inFlightCacheKey) {
          const debounceMs = paceMode === 'smart' ? 600 : 40;
          this.scheduleRecalculation(0, this.totalDistanceKm(), debounceMs);
        }
      }
    });
  }

  /**
   * Registers a weather lookup callback (one-way dependency: weather -> physics).
   * Invalidates the simulation cache whenever the registered provider changes.
   */
  registerWeatherLookup(fn: WeatherPhysicsLookup | null): void {
    if (this.weatherLookup === fn) return;
    this.weatherLookup = fn;
    this.weatherLookupRevision++;
    this.invalidateCache();
  }

  getCachedStartKm(): number {
    return this.cachedStartKm;
  }

  setSurfaceIntervals(intervals: SurfaceInterval[]): void {
    this.terrain.setSurfaceIntervals(intervals);
    this.routeDataVersion++;
    this.invalidateCache();
  }

  setTrackPoints(points: TrackPointTuple[]): void {
    this.terrain.setTrackPoints(points);
    this.routeDataVersion++;
    this.invalidateCache();
  }

  ngOnDestroy(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.activeCancelToken) {
      this.activeCancelToken.cancelled = true;
      this.activeCancelToken = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  invalidateCache(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.activeCancelToken) {
      this.activeCancelToken.cancelled = true;
      this.activeCancelToken = null;
    }
    this.isCalculating.set(false);
    this.cacheKey = '';
    this.inFlightCacheKey = null;
    this.cachedSegments = [];
    this.cachedStartKm = 0;
    this.pendingSmartPowerWatts = null;
    this.committedSmartPowerWatts = null;
    this.latchedSmartFallback = null;
    this.simPowerCache = null;
  }

  getCrr(surface: string, tracktype: string, roadClass: string): number {
    return this.terrain.getCrr(surface, tracktype, roadClass);
  }

  solveRidingSpeed(
    powerWatts: number,
    grade: number,
    crr: number,
    massKg: number,
    cda?: number,
    rho?: number,
    eta?: number,
    headwindMs?: number,
    elevationMeters?: number,
    descentCapCrr?: number
  ): number {
    return this.physics.solveRidingSpeed(powerWatts, grade, crr, massKg, cda, rho, eta, headwindMs, elevationMeters, descentCapCrr);
  }

  powerNeededForSpeed(
    targetKmh: number,
    grade: number,
    crr: number,
    massKg: number,
    cda?: number,
    rho?: number,
    eta?: number,
    headwindMs?: number,
    elevationMeters?: number
  ): number {
    return this.physics.powerNeededForSpeed(targetKmh, grade, crr, massKg, cda, rho, eta, headwindMs, elevationMeters);
  }

  calculateHikeSpeed(
    grade: number,
    tracktype: string,
    massKg: number,
    baseHikeKmh: number
  ): number {
    return this.physics.calculateHikeSpeed(grade, tracktype, massKg, baseHikeKmh);
  }

  getSurfaceAtKm(km: number): { roadClass: string; surface: string; tracktype: string } {
    return this.terrain.getSurfaceAtKm(km);
  }

  getElevationAtKm(km: number): number {
    return this.terrain.getElevationAtKm(km);
  }

  getElevationWithCursor(
    pts: TrackPointTuple[],
    km: number,
    startIdx: number
  ): { ele: number; nextIdx: number } {
    return this.terrain.getElevationWithCursor(pts, km, startIdx);
  }

  getSurfaceWithCursor(
    intervals: SurfaceInterval[],
    km: number,
    startIdx: number
  ): { roadClass: string; surface: string; tracktype: string; nextIdx: number } {
    return this.terrain.getSurfaceWithCursor(intervals, km, startIdx);
  }

  simulateSegments(startKm: number, maxDistanceKm: number): RouteSegment[] {
    const targetWatts = this.getTargetSimulationPowerWatts();
    const currentKey = this.buildCacheKey(startKm, targetWatts);

    if (this.cacheKey === currentKey && this.cachedSegments.length > 0) {
      const lastSeg = this.cachedSegments[this.cachedSegments.length - 1];
      if (lastSeg.cumulativeDistanceKm >= maxDistanceKm - 0.1) {
        return this.cachedSegments;
      }
    }

    const calibration = this.getEffectiveCalibrationFactor();
    const fatigueDriftEnabled = this.isEffectiveFatigueDriftEnabled();
    const segments = this.pacing.simulateSegments(
      startKm,
      maxDistanceKm,
      { powerWatts: targetWatts, fatigueDriftEnabled },
      {
        weatherLookup: this.weatherLookup,
        paceCalibrationFactor: calibration,
        fatigueDriftEnabled,
        empirical: this.getActiveEmpiricalConfig()
      }
    );
    if (this.settings.paceMode() === 'smart') {
      this.committedSmartPowerWatts = targetWatts;
    } else {
      this.committedSmartPowerWatts = null;
    }
    this.cacheKey = currentKey;
    this.cachedStartKm = startKm;
    this.cachedSegments = segments;

    const fullTargetKm = this.totalDistanceKm() || maxDistanceKm;
    if (
      startKm <= 0.1 &&
      this.inFlightCacheKey === currentKey &&
      segments.length > 0 &&
      segments[segments.length - 1].endKm >= fullTargetKm - 0.5
    ) {
      if (this.debounceTimer !== null) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      if (this.activeCancelToken) {
        this.activeCancelToken.cancelled = true;
        this.activeCancelToken = null;
      }
      this.inFlightCacheKey = null;
      queueMicrotask(() => {
        if (this.activeCancelToken === null) {
          this.isCalculating.set(false);
        }
      });
    }
    return segments;
  }

  scheduleRecalculation(startKm: number = 0, distanceKm?: number, debounceMs: number = 40): void {
    const targetDistanceKm = distanceKm !== undefined ? distanceKm : (this.totalDistanceKm() || 4320);
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.activeCancelToken) {
      this.activeCancelToken.cancelled = true;
      this.activeCancelToken = null;
    }

    const targetKey = this.buildCacheKey(startKm, this.getTargetSimulationPowerWatts());
    const cancelToken = { cancelled: false };
    this.activeCancelToken = cancelToken;
    this.inFlightCacheKey = targetKey;
    this.isCalculating.set(true);

    this.debounceTimer = setTimeout(async () => {
      this.debounceTimer = null;
      try {
        await this.runSimulationAsync(startKm, targetDistanceKm, cancelToken);
      } finally {
        if (!cancelToken.cancelled && this.activeCancelToken === cancelToken) {
          this.isCalculating.set(false);
          this.activeCancelToken = null;
          this.inFlightCacheKey = null;
        }
      }
    }, debounceMs);
  }

  async runSimulationAsync(
    startKm: number,
    maxDistanceKm: number,
    cancelToken: { cancelled: boolean },
    chunkSize: number = 10000
  ): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (cancelToken.cancelled) return;

    const targetWatts = this.getTargetSimulationPowerWatts();
    const currentKey = this.buildCacheKey(startKm, targetWatts);
    this.inFlightCacheKey = currentKey;
    const calibration = this.getEffectiveCalibrationFactor();
    const fatigueDriftEnabled = this.isEffectiveFatigueDriftEnabled();
    const empCfg = this.getActiveEmpiricalConfig();

    let segments: RouteSegment[] | null = null;
    if (typeof Worker !== 'undefined' && !this.workerDisabled && maxDistanceKm >= 50) {
      segments = await this.runViaWorker(
        startKm,
        maxDistanceKm,
        targetWatts,
        calibration,
        fatigueDriftEnabled,
        empCfg,
        cancelToken
      );
      if (cancelToken.cancelled) return;
    }

    if (segments === null) {
      segments = await this.pacing.runSimulationAsync(
        startKm,
        maxDistanceKm,
        cancelToken,
        chunkSize,
        { powerWatts: targetWatts, fatigueDriftEnabled },
        {
          weatherLookup: this.weatherLookup,
          paceCalibrationFactor: calibration,
          fatigueDriftEnabled,
          empirical: empCfg
        }
      );
      if (cancelToken.cancelled) return;
    }

    if (this.settings.paceMode() === 'smart') {
      this.committedSmartPowerWatts = targetWatts;
    } else {
      this.committedSmartPowerWatts = null;
    }
    this.cacheKey = currentKey;
    this.cachedStartKm = startKm;
    this.cachedSegments = segments;
    if (this.inFlightCacheKey === currentKey) {
      this.inFlightCacheKey = null;
    }
    this.cacheVersion.update((v) => v + 1);
  }

  /**
   * Ensures the segment cache actually covers `[startKm, startKm + neededDistanceKm]`
   * for the committed physics settings and weather provider revision.
   */
  ensureCacheCovered(startKm: number, neededDistanceKm: number): void {
    const segments = this.cachedSegments;
    const requestedEndKm = startKm + Math.max(0, neededDistanceKm);
    const cacheValid = this.isCommittedCacheValid();
    const startsBefore = cacheValid && segments[0].startKm <= startKm + 0.1;
    const coversEnd = cacheValid && segments[segments.length - 1].endKm >= requestedEndKm - 0.1;
    if (startsBefore && coversEnd) {
      return;
    }

    const simStartKm = cacheValid ? Math.min(0, startKm) : 0;
    const targetEnd = this.getFullRouteTargetKm(requestedEndKm);
    this.simulateSegments(simStartKm, Math.max(0, targetEnd - simStartKm));
  }

  calculateEtaSeconds(startMile: number, targetMile: number): number {
    const distanceMiles = Math.max(0, targetMile - startMile);
    if (distanceMiles <= 0.001) return 0;

    const paceMode = this.settings.paceMode();
    if (paceMode === 'speed') {
      const speed = Math.max(1.0, this.settings.avgSpeedMph());
      return (distanceMiles / speed) * 3600;
    }

    const startKm = startMile * KM_PER_MILE;
    const targetKm = targetMile * KM_PER_MILE;

    const segments = this.cachedSegments;
    const cacheValid = this.isCommittedCacheValid();
    if (cacheValid) {
      const startsBefore = segments[0].startKm <= startKm + 0.1;
      const coversEnd = segments[segments.length - 1].endKm >= targetKm - 0.1;
      if (startsBefore && coversEnd) {
        const tStart = this.pacing.queryCumulativeSeconds(segments, startKm);
        const tEnd = this.pacing.queryCumulativeSeconds(segments, targetKm);
        const diff = Math.max(0, tEnd - tStart);
        if (diff > 0) return diff;
      }
    }

    const synSegments = this.simulateSegments(0, this.getFullRouteTargetKm(targetKm));
    const tStart = this.pacing.queryCumulativeSeconds(synSegments, startKm);
    const tEnd = this.pacing.queryCumulativeSeconds(synSegments, targetKm);
    const delta = Math.max(0, tEnd - tStart);
    if (delta <= 0) {
      const fallbackSpeed = Math.max(1.0, this.settings.avgSpeedMph());
      return (distanceMiles / fallbackSpeed) * 3600;
    }
    return delta;
  }

  /**
   * Computes P10 / P50 / P90 ETA range in O(1) using cached simulation and up to 8 empirical/weather samples.
   */
  calculateEtaWithUncertainty(startMile: number, targetMile: number): EtaUncertaintyBand {
    const etaSeconds = this.calculateEtaSeconds(startMile, targetMile);
    const distanceKm = Math.max(0, (targetMile - startMile) * KM_PER_MILE);
    if (etaSeconds <= 0 || distanceKm <= 0.1) {
      return computeEtaUncertaintyBand({ etaSeconds, distanceKm, hasEmpiricalData: false });
    }

    const startKm = startMile * KM_PER_MILE;
    const targetKm = targetMile * KM_PER_MILE;
    const empSegs = this.settings.useEmpiricalCalibration() ? this.empirical.segments()?.segments ?? [] : [];
    const hasEmpiricalData = empSegs.length > 0;

    let sampleSum = 0;
    let sampleCnt = 0;
    let habSum = 0;
    let hasWetConditions = false;
    let maxHeadwindKmh = 0;
    let empCursor = 0;
    const probes = Math.min(8, Math.max(2, Math.round(distanceKm / 10)));
    const pts = this.trackPoints();

    for (let i = 0; i < probes; i++) {
      const frac = probes === 1 ? 0.5 : i / (probes - 1);
      const km = startKm + frac * (targetKm - startKm);
      if (hasEmpiricalData) {
        const res = getEmpiricalSegmentWithCursor(empSegs, km, empCursor);
        empCursor = res.nextIdx;
        if (res.segment) {
          sampleSum += res.segment[10];
          habSum += res.segment[4];
          sampleCnt++;
        }
      }
      if (this.weatherLookup && pts.length > 1) {
        const cond = this.weatherLookup(km, etaSeconds * frac, 0);
        if (cond) {
          if ((cond.rainMmH ?? 0) >= 0.5 || (cond.soilMoisture ?? 0) >= 0.32) {
            hasWetConditions = true;
          }
          const hwKmh = Math.abs((cond.headwindMs ?? 0) * 3.6);
          if (hwKmh > maxHeadwindKmh) {
            maxHeadwindKmh = hwKmh;
          }
        }
      }
    }

    const isSmartMode = this.settings.paceMode() === 'smart';
    const smartConfidence =
      isSmartMode && typeof this.settings.smartPowerEstimate === 'function'
        ? this.settings.smartPowerEstimate().confidence
        : undefined;

    return computeEtaUncertaintyBand({
      etaSeconds,
      distanceKm,
      hasEmpiricalData,
      avgSampleCount: sampleCnt > 0 ? sampleSum / sampleCnt : undefined,
      habFraction: sampleCnt > 0 ? habSum / sampleCnt : 0,
      hasWetConditions,
      headwindSpeedKmh: maxHeadwindKmh,
      isSmartMode,
      smartConfidence
    });
  }

  queryCumulativeSeconds(segments: RouteSegment[], routeKm: number): number {
    return this.pacing.queryCumulativeSeconds(segments, routeKm);
  }

  getClimbPhysicsStats(startMile: number, endMile: number): ClimbPhysicsStats {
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

    const paceMode = this.settings.paceMode();
    if (paceMode === 'speed') {
      const speed = Math.max(1.0, this.settings.avgSpeedMph());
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

    let segments = this.cachedSegments;
    const cacheValid = this.isCommittedCacheValid();
    const startsBefore = cacheValid && segments[0].startKm <= startKm + 0.1;
    const coversEnd = cacheValid && segments[segments.length - 1].endKm >= endKm - 0.1;
    if (!startsBefore || !coversEnd) {
      segments = this.simulateSegments(0, this.getFullRouteTargetKm(endKm));
    }

    if (!segments.length) {
      const speed = Math.max(1.0, this.settings.avgSpeedMph());
      const estimatedSeconds = Math.round((distanceMiles / speed) * 3600);
      return {
        estimatedSeconds,
        hikeBikeDistanceKm: 0,
        hikeBikeDistanceMiles: 0,
        hikeBikeDistanceMeters: 0,
        hikeBikeSeconds: 0
      };
    }

    return this.pacing.getClimbPhysicsStats(startMile, endMile, segments, paceMode, this.settings.avgSpeedMph());
  }

  /** Returns local predicted riding speed (km/h) around `mile` for real-time climb pacing ratio. */
  getPredictedSpeedAtMileKmh(mile: number, totalRouteMiles?: number): number {
    if (this.settings.paceMode() === 'speed') {
      return Math.max(1.0, this.settings.avgSpeedMph()) * KM_PER_MILE;
    }
    const km = Math.max(0, Number.isFinite(mile) ? mile * KM_PER_MILE : 0);
    if (this.trackPoints().length >= 2) {
      this.ensureCacheCovered(km, 0.25);
      const segSpeed = this.findSegmentSpeedKmh(this.cachedSegments, km);
      if (segSpeed !== null) {
        return Math.max(1.0, Math.min(75.0, segSpeed));
      }
    }
    const maxMile = totalRouteMiles && totalRouteMiles > 0 ? totalRouteMiles : mile + 0.1;
    const lo = Math.max(0, mile - 0.025);
    const hi = Math.min(maxMile, Math.max(lo + 0.02, mile + 0.025));
    const spanKm = (hi - lo) * KM_PER_MILE;
    if (spanKm <= 0.005) {
      return Math.max(1.0, this.settings.avgSpeedMph()) * KM_PER_MILE;
    }
    const dtSec = this.calculateEtaSeconds(lo, hi);
    if (!Number.isFinite(dtSec) || dtSec <= 0.5) {
      return Math.max(1.0, this.settings.avgSpeedMph()) * KM_PER_MILE;
    }
    return Math.max(1.0, Math.min(75.0, (spanKm / dtSec) * 3600));
  }

  /**
   * Computes physics-derived riding/hike-a-bike speed (km/h) at `mile` for an explicit
   * wattage without mutating global app ETA caches (used by GPS Simulator Power mode).
   */
  getPredictedSpeedAtMileWithPowerKmh(
    mile: number,
    powerWatts: number,
    totalRouteMiles?: number
  ): number {
    const cleanWatts = Math.max(0, Number.isFinite(powerWatts) ? powerWatts : 150);
    const km = Math.max(0, Number.isFinite(mile) ? mile * KM_PER_MILE : 0);
    const ptsLen = this.trackPoints().length;
    if (ptsLen < 2) {
      return Math.max(1.0, this.settings.avgSpeedMph()) * KM_PER_MILE;
    }

    if (
      isPhysicsPaceMode(this.settings.paceMode()) &&
      Math.abs(cleanWatts - this.getCommittedSimulationPowerWatts()) < 0.5
    ) {
      this.ensureCacheCovered(km, 0.25);
      const fromMain = this.findSegmentSpeedKmh(this.cachedSegments, km);
      if (fromMain !== null) {
        return Math.max(1.0, Math.min(75.0, fromMain));
      }
    }

    const routeMaxKm =
      this.totalDistanceKm() ||
      (totalRouteMiles && totalRouteMiles > 0 ? totalRouteMiles * KM_PER_MILE : km + 25);
    const windowAnchorKm = Math.floor(km / 5) * 5;
    const simFromKm = Math.max(0, windowAnchorKm - 2.0);
    const simEndKm = Math.min(routeMaxKm, windowAnchorKm + 25.0);
    const simSpanKm = Math.max(0.1, simEndKm - simFromKm);
    const startRideDay = this.estimateRideDayAtKm(simFromKm, cleanWatts);

    const empKey =
      this.settings.useEmpiricalCalibration() && this.empirical.hasEmpiricalData()
        ? `_e${this.empirical.revision()}`
        : '_e0';
    const key = `${cleanWatts}_${this.settings.climbSurgePercent()}_${this.settings.climbSurgeDurationMinutes()}_${this.settings.hikeBikeThresholdKmh()}_${this.settings.hikeBikeBaseSpeedKmh()}_${this.settings.totalSystemMassKg().toFixed(1)}_p${ptsLen}_s${this.surfaceIntervals().length}_w${this.weatherLookupRevision}${empKey}_d${Math.round(startRideDay * 2)}`;

    const cached = this.simPowerCache;
    if (cached && cached.key === key && km >= cached.startKm && km <= cached.endKm) {
      const hit = this.findSegmentSpeedKmh(cached.segments, km);
      if (hit !== null) {
        return Math.max(1.0, Math.min(75.0, hit));
      }
    }

    const empCfg = this.getActiveEmpiricalConfig();
    const segments = this.pacing.simulateSegments(
      simFromKm,
      simSpanKm,
      { powerWatts: cleanWatts, paceMode: 'power' },
      {
        weatherLookup: this.weatherLookup,
        paceCalibrationFactor: 1.0,
        empirical: empCfg ? { ...empCfg, startRideDay } : null
      }
    );

    if (segments.length > 0) {
      const actualEnd = segments[segments.length - 1].endKm;
      this.simPowerCache = {
        key,
        startKm: simFromKm === 0 ? 0 : windowAnchorKm,
        endKm: actualEnd,
        segments
      };
      const speed = this.findSegmentSpeedKmh(segments, km);
      if (speed !== null) {
        return Math.max(1.0, Math.min(75.0, speed));
      }
    }

    return Math.max(1.0, this.settings.avgSpeedMph()) * KM_PER_MILE;
  }

  private findSegmentSpeedKmh(segments: RouteSegment[], km: number): number | null {
    if (!segments.length) return null;
    if (km < segments[0].startKm - 0.05 || km > segments[segments.length - 1].endKm + 0.05) {
      return null;
    }
    let lo = 0;
    let hi = segments.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].startKm <= km) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const speed = segments[best]?.speedKmh;
    return typeof speed === 'number' && Number.isFinite(speed) ? speed : null;
  }

  private getActiveEmpiricalConfig(): EmpiricalSimulationConfig | null {
    if (!this.settings.useEmpiricalCalibration()) return null;
    const model = this.empirical.physicsModel();
    const segs = this.empirical.segments()?.segments;
    if (!model || !segs || !segs.length) return null;
    return { physicsModel: model, segments: segs };
  }

  /**
   * Estimates cumulative route ride day (1-indexed) at `routeKm` without triggering
   * a synchronous full-route rebuild (used by Smart Auto Power and simPowerCache
   * to keep altitude acclimatization aligned with forward EtaPhysicsService).
   */
  estimateRideDayAtKm(routeKm: number, powerWatts?: number): number {
    if (!Number.isFinite(routeKm) || routeKm <= 0.1) {
      return 1;
    }
    const segs = this.cachedSegments;
    if (
      segs.length > 0 &&
      this.cachedStartKm <= 0.1 &&
      segs[segs.length - 1].endKm >= routeKm - 0.1 &&
      isPhysicsPaceMode(this.settings.paceMode())
    ) {
      return 1 + this.pacing.queryCumulativeSeconds(segs, routeKm) / 3600 / 14;
    }
    const w = Math.max(50, powerWatts ?? this.getCommittedSimulationPowerWatts());
    const estKmh = Math.max(10, Math.min(28, 15 * Math.pow(w / 100, 0.45)));
    return 1 + Math.max(0, routeKm) / (estKmh * 14);
  }

  private getFullRouteTargetKm(requestedEndKm: number): number {
    const routeKm = this.totalDistanceKm();
    return Math.max(requestedEndKm + 10.0, routeKm > 0 ? routeKm : 100.0);
  }

  private getTargetSimulationPowerWatts(): number {
    if (this.settings.paceMode() !== 'smart') {
      return this.settings.riderPowerWatts();
    }
    if (this.pendingSmartPowerWatts !== null) {
      return this.pendingSmartPowerWatts;
    }
    return typeof this.settings.effectivePowerWatts === 'function'
      ? this.settings.effectivePowerWatts()
      : this.settings.riderPowerWatts();
  }

  private getCommittedSimulationPowerWatts(): number {
    if (this.settings.paceMode() !== 'smart') {
      return this.settings.riderPowerWatts();
    }
    if (this.committedSmartPowerWatts !== null) {
      return this.committedSmartPowerWatts;
    }
    return this.getTargetSimulationPowerWatts();
  }

  private isCommittedCacheValid(): boolean {
    if (this.cachedSegments.length === 0 || !this.cacheKey) {
      return false;
    }
    return (
      this.cacheKey ===
      this.buildCacheKey(this.cachedStartKm, this.getCommittedSimulationPowerWatts())
    );
  }

  private getEffectiveCalibrationFactor(): number {
    // Smart power already incorporates current real-world efficiency & fatigue
    return this.settings.paceMode() === 'smart' ? 1.0 : this.settings.paceCalibrationFactor();
  }

  /** Fatigue drift applies in fixed power mode only so Smart Auto Power never double-counts fatigue. */
  private isEffectiveFatigueDriftEnabled(): boolean {
    if (typeof this.settings.fatigueDriftEnabled !== 'function') return false;
    return this.settings.fatigueDriftEnabled() && this.settings.paceMode() === 'power';
  }

  private ensureWorker(): Worker | null {
    if (this.workerDisabled || typeof Worker === 'undefined') return null;
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./eta-simulation.worker', import.meta.url), {
          type: 'module'
        });
      } catch {
        this.workerDisabled = true;
        return null;
      }
    }
    return this.worker;
  }

  private buildWeatherGridForWorker(
    startKm: number,
    maxDistanceKm: number,
    powerWatts: number
  ): WeatherGridPoint[] | null {
    if (!this.weatherLookup) return null;
    const pts = this.trackPoints();
    if (!pts.length) return null;
    const maxRouteKm = pts[pts.length - 1][3];
    const endKm = Math.min(maxRouteKm, startKm + maxDistanceKm);
    const step = 5;
    const estKmh = Math.max(10, Math.min(28, 15 * Math.pow(Math.max(50, powerWatts) / 100, 0.45)));
    const grid: WeatherGridPoint[] = [];
    let idx = 0;

    for (let km = startKm; km <= endKm + 0.01; km += step) {
      const clampedKm = Math.min(endKm, km);
      while (idx < pts.length - 2 && pts[idx + 1][3] < clampedKm) idx++;
      const bearing =
        idx < pts.length - 1
          ? calculateBearing(pts[idx][0], pts[idx][1], pts[idx + 1][0], pts[idx + 1][1])
          : 0;
      const estEtaSec = Math.max(0, ((clampedKm - startKm) / estKmh) * 3600);
      const cond = this.weatherLookup(clampedKm, estEtaSec, bearing);
      grid.push({
        km: clampedKm,
        headwindMs: cond && Number.isFinite(cond.headwindMs) ? cond.headwindMs! : 0,
        rainMmH: cond && Number.isFinite(cond.rainMmH) ? cond.rainMmH! : 0,
        soilMoisture: cond && Number.isFinite(cond.soilMoisture) ? cond.soilMoisture! : 0,
        apparentTempC: cond?.apparentTempC
      });
    }
    return grid;
  }

  private runViaWorker(
    startKm: number,
    maxDistanceKm: number,
    powerWatts: number,
    calibration: number,
    fatigueDriftEnabled: boolean,
    empirical: EmpiricalSimulationConfig | null,
    cancelToken: { cancelled: boolean }
  ): Promise<RouteSegment[] | null> {
    const worker = this.ensureWorker();
    if (!worker) return Promise.resolve(null);

    if (this.workerRouteDataVersion !== this.routeDataVersion) {
      worker.postMessage({
        type: 'SET_ROUTE_DATA',
        trackPoints: this.trackPoints(),
        smoothedElevations: this.terrain.getSmoothedElevations(),
        surfaceIntervals: this.surfaceIntervals()
      });
      this.workerRouteDataVersion = this.routeDataVersion;
    }

    const requestId = ++this.workerRequestSeq;
    const context = this.pacing.getSimulationContext({
      powerWatts,
      fatigueDriftEnabled
    });
    const weatherGrid = this.buildWeatherGridForWorker(startKm, maxDistanceKm, powerWatts);

    return new Promise<RouteSegment[] | null>((resolve) => {
      const cleanup = (): void => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };

      const onMsg = (ev: MessageEvent): void => {
        const msg = ev.data as { type?: string; requestId?: number; segments?: RouteSegment[] };
        if (!msg || msg.requestId !== requestId) return;
        cleanup();
        if (cancelToken.cancelled) {
          resolve(null);
          return;
        }
        if (msg.type === 'RESULT' && Array.isArray(msg.segments)) {
          resolve(msg.segments);
        } else {
          resolve(null);
        }
      };

      const onErr = (): void => {
        cleanup();
        this.workerDisabled = true;
        resolve(null);
      };

      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage({
        type: 'SIMULATE',
        requestId,
        startKm,
        maxDistanceKm,
        context,
        calibration,
        fatigueDriftEnabled,
        empirical,
        weatherGrid
      });
    });
  }

  private buildCacheKey(startKm: number, powerOverride?: number): string {
    const power = powerOverride ?? this.getCommittedSimulationPowerWatts();
    const paceMode = this.settings.paceMode();
    const surgePct = this.settings.climbSurgePercent();
    const surgeDurMin = this.settings.climbSurgeDurationMinutes();
    const hikeThreshKmh = this.settings.hikeBikeThresholdKmh();
    const hikeBaseKmh = this.settings.hikeBikeBaseSpeedKmh();
    const massKg = this.settings.totalSystemMassKg();
    const flatSpeedKmh = this.settings.avgSpeedMph() * KM_PER_MILE;
    const cal = this.getEffectiveCalibrationFactor();
    const empKey = this.settings.useEmpiricalCalibration() && this.empirical.hasEmpiricalData()
      ? `_e${this.empirical.revision()}`
      : '_e0';
    const fatigueKey = this.isEffectiveFatigueDriftEnabled() ? '_f1' : '_f0';
    const pcEnabled =
      typeof this.settings.personalCalibrationEnabled === 'function'
        ? this.settings.personalCalibrationEnabled()
        : false;
    const pc =
      pcEnabled && typeof this.settings.personalCalibration === 'function'
        ? this.settings.personalCalibration()
        : null;
    const pcKey = pc
      ? `_pc${pc.cdaM2.toFixed(3)}_${pc.descentSkillFactor.toFixed(2)}_${pc.hikeSpeedFactor.toFixed(2)}`
      : '_pc0';
    return `${startKm.toFixed(2)}_${paceMode}_${power}_${surgePct}_${surgeDurMin}_${hikeThreshKmh}_${hikeBaseKmh}_${massKg.toFixed(1)}_${flatSpeedKmh.toFixed(1)}_${cal.toFixed(3)}_w${this.weatherLookupRevision}${empKey}${fatigueKey}${pcKey}`;
  }
}
