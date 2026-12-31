import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { updatePersonalCalibration } from '../../data/math/personal-calibration-math';
import { estimateSmartPower, type SmartWeatherConditions } from '../../data/math/smart-power-math';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { RiderTelemetryService } from '../navigation/rider-telemetry.service';
import { SettingsService } from '../settings/settings.service';
import { EtaPhysicsService } from './eta-physics.service';
import { TerrainProfileService } from './terrain-profile.service';

export type SmartWeatherLookup = (
  routeKm: number,
  timestampMs: number,
  travelBearingDeg: number
) => SmartWeatherConditions | null;

/**
 * Reactively computes normalized sustainable riding power (W) from the rider's
 * 24-hour 15s telemetry buffer, rig mass, surface/empirical Crr, and weather history.
 */
@Injectable({
  providedIn: 'root'
})
export class SmartPowerService implements OnDestroy {
  private readonly telemetry = inject(RiderTelemetryService);
  private readonly settings = inject(SettingsService);
  private readonly terrain = inject(TerrainProfileService);
  private readonly empirical = inject(EmpiricalDataService);
  private readonly etaPhysics = inject(EtaPhysicsService, { optional: true });

  private weatherLookup: SmartWeatherLookup | null = null;
  private readonly weatherRevision = signal<number>(0);
  private readonly decayTick = signal<number>(0);
  private decayTimer: ReturnType<typeof setInterval> | null = null;
  private referenceNowMs: number | undefined;
  private lastCalibratedPointCount = 0;

  constructor() {
    effect(() => {
      // Subscribe to all physics, telemetry, weather, and settings inputs
      const pts = typeof this.telemetry.activePoints === 'function'
        ? this.telemetry.activePoints()
        : this.telemetry.points();
      if (typeof this.telemetry.simulatedClockMs === 'function') {
        this.telemetry.simulatedClockMs();
      }
      void pts;
      this.settings.smartPowerWindowMinutes();
      this.settings.riderPowerWatts();
      this.settings.totalSystemMassKg();
      this.settings.hikeBikeThresholdKmh();
      this.settings.selectedRouteKey();
      this.settings.useEmpiricalCalibration();
      this.terrain.surfaceIntervals();
      this.terrain.trackPoints();
      this.empirical.revision();
      this.weatherRevision();
      this.decayTick();

      untracked(() => this.recompute());
    });

    if (typeof window !== 'undefined') {
      // Periodically age out stale moving segments when stationary without new GPS fixes
      this.decayTimer = window.setInterval(() => {
        const count =
          typeof this.telemetry.activePoints === 'function'
            ? this.telemetry.activePoints().length
            : this.telemetry.pointCount();
        if (count > 0 && this.settings.paceMode() === 'smart') {
          this.decayTick.update((v) => v + 1);
        }
      }, 30_000);
    }
  }

  ngOnDestroy(): void {
    if (this.decayTimer !== null) {
      clearInterval(this.decayTimer);
      this.decayTimer = null;
    }
  }

  /** Registers one-way historical weather lookup from WeatherService -> SmartPowerService. */
  registerWeatherLookup(fn: SmartWeatherLookup | null): void {
    if (this.weatherLookup === fn) return;
    this.weatherLookup = fn;
    this.weatherRevision.update((v) => v + 1);
  }

  /** Triggers an immediate recalculation (optionally anchored to an explicit reference clock for tests). */
  recompute(nowMs?: number): void {
    if (nowMs !== undefined) {
      this.referenceNowMs = nowMs;
    }

    const useEmp = this.settings.useEmpiricalCalibration();
    const empiricalModel = useEmp ? this.empirical.physicsModel() : null;
    const empiricalSegments = useEmp ? this.empirical.segments()?.segments ?? null : null;
    const activePts =
      typeof this.telemetry.activePoints === 'function'
        ? this.telemetry.activePoints()
        : this.telemetry.points();
    const simClock =
      typeof this.telemetry.simulatedClockMs === 'function'
        ? this.telemetry.simulatedClockMs()
        : null;

    const estimate = estimateSmartPower({
      points: activePts,
      nowMs: this.referenceNowMs ?? simClock ?? Date.now(),
      windowMinutes: this.settings.smartPowerWindowMinutes(),
      fallbackPowerWatts: this.settings.riderPowerWatts(),
      totalSystemMassKg: this.settings.totalSystemMassKg(),
      hikeBikeThresholdKmh: this.settings.hikeBikeThresholdKmh(),
      activeRouteId: this.settings.selectedRouteKey(),
      empiricalModel,
      empiricalSegments,
      getSurfaceAtKm: (km) => this.terrain.getSurfaceAtKm(km),
      getElevationAtKm: (km) => this.terrain.getSmoothedElevationAtKm(km),
      getRideDayAtKm: (km) =>
        this.etaPhysics
          ? this.etaPhysics.estimateRideDayAtKm(km)
          : 1 + Math.max(0, km) / 220,
      getWeatherAtKmAndTimestamp: this.weatherLookup ?? undefined
    });

    this.settings.setSmartPowerEstimate(estimate);

    // Closed-loop personal calibration learning (CdA, descent skill, HAB speed)
    if (
      typeof this.settings.personalCalibrationEnabled === 'function' &&
      this.settings.personalCalibrationEnabled() &&
      activePts.length >= 8 &&
      activePts.length - this.lastCalibratedPointCount >= 5
    ) {
      this.lastCalibratedPointCount = activePts.length;
      const refWatts =
        !estimate.usingFallback && estimate.watts > 0
          ? estimate.watts
          : this.settings.riderPowerWatts();
      const currentProfile = this.settings.personalCalibration();
      const updated = updatePersonalCalibration({
        current: currentProfile,
        points: activePts,
        referencePowerWatts: refWatts,
        totalSystemMassKg: this.settings.totalSystemMassKg(),
        hikeBikeBaseSpeedKmh: this.settings.hikeBikeBaseSpeedKmh(),
        nowMs: this.referenceNowMs ?? simClock ?? Date.now(),
        activeRouteId: this.settings.selectedRouteKey(),
        empiricalSegments,
        getSurfaceAtKm: (km) => this.terrain.getSurfaceAtKm(km),
        getElevationAtKm: (km) => this.terrain.getSmoothedElevationAtKm(km),
        getWeatherAtKmAndTimestamp: this.weatherLookup ?? undefined
      });
      if (
        updated.cdaM2 !== currentProfile.cdaM2 ||
        updated.descentSkillFactor !== currentProfile.descentSkillFactor ||
        updated.hikeSpeedFactor !== currentProfile.hikeSpeedFactor
      ) {
        this.settings.setPersonalCalibration(updated);
      }
    }
  }
}
