import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { AnyTrackPointTuple, DEG_TO_RAD, haversineMeters, normalizeBearing } from '../../data/math/geo-math';
import { METERS_PER_MILE } from '../../data/math/units';
import { RouteDataService } from '../route/route-data.service';
import { TurnGuidanceService } from './turn-guidance.service';

export interface GpsFixRecord {
  latitude: number;
  longitude: number;
  timestamp: number;
  projectedMile?: number | null;
  heading?: number | null;
  accuracyMeters?: number | null;
}

export const MAX_EXTRAPOLATION_SECONDS = 4.0;
export const DECELERATION_DURATION_SECONDS = 2.0;
export const MIN_MOVING_SPEED_KPH = 1.0;
export const MIN_DISPLACEMENT_METERS = 1.0;

const METERS_PER_DEG_LAT = 111132;
const MIN_COS_LAT = 1e-6;

/**
 * Integrates velocity over elapsedSec assuming constant speed for `MAX_EXTRAPOLATION_SECONDS`
 * followed by linear deceleration to 0 over `DECELERATION_DURATION_SECONDS`.
 * Monotonically non-decreasing in magnitude (never teleports backwards when speed decays).
 */
export function computeExtrapolatedDistanceMeters(
  speedKph: number,
  elapsedSec: number,
  maxExtrapSec = MAX_EXTRAPOLATION_SECONDS,
  decaySec = DECELERATION_DURATION_SECONDS,
): { distanceMeters: number; effectiveSpeedKph: number } {
  const safeElapsed = Math.max(0, elapsedSec);
  const v = speedKph / 3.6;

  if (safeElapsed <= maxExtrapSec) {
    return {
      distanceMeters: v * safeElapsed,
      effectiveSpeedKph: speedKph,
    };
  }

  const dt = Math.min(safeElapsed - maxExtrapSec, decaySec);
  const decayFactor = Math.max(0, 1 - dt / decaySec);
  const distanceMeters = v * maxExtrapSec + v * (dt - (dt * dt) / (2 * decaySec));

  return {
    distanceMeters,
    effectiveSpeedKph: speedKph * decayFactor,
  };
}

@Injectable({
  providedIn: 'root',
})
export class DeadReckoningService implements OnDestroy {
  private readonly routeService = inject(RouteDataService, { optional: true });
  private readonly turnGuidance = inject(TurnGuidanceService, { optional: true });

  private previousFix: GpsFixRecord | null = null;
  private currentFix: GpsFixRecord | null = null;
  private baseTimestamp = 0;
  private animFrameId: number | null = null;
  private isRunning = false;
  private timeScale = 1;

  // Reactive Signals
  readonly isTracking = signal<boolean>(false);
  readonly speedKph = signal<number>(0);
  readonly interpolatedMile = signal<number>(0);
  readonly interpolatedCoords = signal<[number, number] | null>(null);
  readonly interpolatedHeading = signal<number>(0);

  readonly isMoving = computed(() => Math.abs(this.speedKph()) >= MIN_MOVING_SPEED_KPH);

  ngOnDestroy(): void {
    this.stop();
  }

  /**
   * Registers a new GPS location fix from geolocation or simulator.
   */
  updateGpsFix(fix: GpsFixRecord, fallbackSpeedKph?: number | null, timeScale = 1): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.baseTimestamp = now;
    this.timeScale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;

    const prev = this.currentFix;
    this.previousFix = prev;
    this.currentFix = fix;

    let calculatedSpeedKph = 0;

    if (
      typeof fallbackSpeedKph === 'number' &&
      Number.isFinite(fallbackSpeedKph) &&
      Math.abs(fallbackSpeedKph) >= MIN_MOVING_SPEED_KPH
    ) {
      calculatedSpeedKph = fallbackSpeedKph;
    } else if (prev) {
      const distMeters = haversineMeters(prev.latitude, prev.longitude, fix.latitude, fix.longitude);
      const deltaSec = Math.max(0.001, (fix.timestamp - prev.timestamp) / 1000);

      if (distMeters >= MIN_DISPLACEMENT_METERS && deltaSec > 0.05) {
        calculatedSpeedKph = (distMeters / deltaSec) * 3.6;
      } else {
        calculatedSpeedKph = 0;
      }
    }

    if (Math.abs(calculatedSpeedKph) < MIN_MOVING_SPEED_KPH) {
      calculatedSpeedKph = 0;
    }

    this.speedKph.set(calculatedSpeedKph);

    const currentInterp = this.interpolatedMile();
    const isMovingForward = calculatedSpeedKph >= MIN_MOVING_SPEED_KPH;
    const isMovingBackward = calculatedSpeedKph <= -MIN_MOVING_SPEED_KPH;

    let initialMile = fix.projectedMile ?? currentInterp;
    const hasContinuousFix = prev !== null && currentInterp > 0;
    const MAX_JITTER_WINDOW_MILES = 0.05;

    if (hasContinuousFix && fix.projectedMile !== undefined && fix.projectedMile !== null) {
      const delta = fix.projectedMile - currentInterp;
      if (Math.abs(delta) <= MAX_JITTER_WINDOW_MILES) {
        if (isMovingForward) {
          initialMile = Math.max(currentInterp, fix.projectedMile);
        } else if (isMovingBackward) {
          initialMile = Math.min(currentInterp, fix.projectedMile);
        }
      }
    }
    this.interpolatedMile.set(initialMile);

    this.currentFix = {
      ...fix,
      projectedMile: initialMile,
    };

    const pts = this.getActiveTrackPoints();
    const canonicalTotal = this.getCanonicalTotalMiles();
    if (initialMile !== undefined && initialMile !== null && pts.length >= 2 && this.turnGuidance) {
      const coords = this.turnGuidance.interpolatePointAtMile(pts, initialMile, canonicalTotal);
      this.interpolatedCoords.set([coords[0], coords[1]]);
      let heading = this.turnGuidance.getRouteTangentBearing(pts, initialMile, 25.0, canonicalTotal);
      if (calculatedSpeedKph < 0) {
        heading = normalizeBearing(heading + 180);
      }
      this.interpolatedHeading.set(heading);
    } else {
      this.interpolatedCoords.set([fix.latitude, fix.longitude]);
      if (typeof fix.heading === 'number' && Number.isFinite(fix.heading)) {
        this.interpolatedHeading.set(normalizeBearing(fix.heading));
      }
    }

    if (!this.isRunning) {
      this.startLoop();
    }
  }

  /**
   * Immediately updates the extrapolation speed or timeScale from the current interpolated
   * position without waiting for the next GPS fix.
   */
  updateSpeed(speedKph: number, timeScale?: number): void {
    if (!this.currentFix) {
      this.speedKph.set(0);
      return;
    }

    const validSpeed =
      Number.isFinite(speedKph) && Math.abs(speedKph) >= MIN_MOVING_SPEED_KPH ? speedKph : 0;

    // Anchor current extrapolated position before changing velocity/timescale so motion stays continuous.
    this.interpolatePosition();
    if (typeof timeScale === 'number' && Number.isFinite(timeScale) && timeScale > 0) {
      this.timeScale = timeScale;
    }
    const coords = this.interpolatedCoords();
    this.currentFix = {
      ...this.currentFix,
      latitude: coords ? coords[0] : this.currentFix.latitude,
      longitude: coords ? coords[1] : this.currentFix.longitude,
      projectedMile: this.interpolatedMile(),
      heading: this.interpolatedHeading(),
    };
    this.baseTimestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.speedKph.set(validSpeed);
  }

  /**
   * Halts dead-reckoning loop and resets all tracking state.
   */
  stop(): void {
    this.isRunning = false;
    this.timeScale = 1;
    this.isTracking.set(false);
    if (this.animFrameId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    this.previousFix = null;
    this.currentFix = null;
    this.speedKph.set(0);
  }

  /**
   * Resets dead-reckoning state and initializes to an explicit route mile, coordinates, and heading.
   */
  reset(mile = 0, coords: [number, number] | null = null, heading = 0): void {
    this.stop();
    this.interpolatedMile.set(mile);
    this.interpolatedCoords.set(coords);
    this.interpolatedHeading.set(heading);
  }

  private getActiveTrackPoints(): readonly AnyTrackPointTuple[] {
    const guidance =
      typeof this.routeService?.guidanceTrackPoints === 'function'
        ? this.routeService.guidanceTrackPoints()
        : [];
    return (
      guidance && guidance.length >= 2 ? guidance : this.routeService?.trackPoints() || []
    ) as readonly AnyTrackPointTuple[];
  }

  private getCanonicalTotalMiles(): number | undefined {
    const rawPoints = this.routeService?.trackPoints?.();
    if (rawPoints && rawPoints.length > 0) {
      return rawPoints[rawPoints.length - 1][4];
    }
    const total = this.routeService?.totalMilesSignal?.();
    return typeof total === 'number' && total > 0 ? total : undefined;
  }

  private startLoop(): void {
    if (typeof window === 'undefined') return;
    this.isRunning = true;
    this.isTracking.set(true);

    const tick = () => {
      if (!this.isRunning) return;
      this.interpolatePosition();
      this.animFrameId = window.requestAnimationFrame(tick);
    };

    this.animFrameId = window.requestAnimationFrame(tick);
  }

  private interpolatePosition(): void {
    if (!this.currentFix) return;

    const speed = this.speedKph();
    if (Math.abs(speed) < MIN_MOVING_SPEED_KPH) {
      this.interpolatedCoords.set([this.currentFix.latitude, this.currentFix.longitude]);
      if (this.currentFix.projectedMile !== undefined && this.currentFix.projectedMile !== null) {
        this.interpolatedMile.set(this.currentFix.projectedMile);
      }
      return;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedSec = Math.max(0, (now - this.baseTimestamp) / 1000);

    const { distanceMeters, effectiveSpeedKph } = computeExtrapolatedDistanceMeters(
      speed * this.timeScale,
      elapsedSec,
    );
    const distanceTraveledMiles = distanceMeters / METERS_PER_MILE;

    const baseMile = this.currentFix.projectedMile;
    const pts = this.getActiveTrackPoints();
    const canonicalTotal = this.getCanonicalTotalMiles();

    if (baseMile !== undefined && baseMile !== null && pts.length >= 2) {
      const targetMile = baseMile + distanceTraveledMiles;
      const mileIdx = pts[0].length >= 7 ? 6 : 4;
      const totalTrackMiles = canonicalTotal ?? pts[pts.length - 1][mileIdx] ?? 0;
      const minTrackMiles = pts[0][mileIdx] ?? 0;
      const clampedMile = Math.max(minTrackMiles, Math.min(totalTrackMiles, targetMile));

      this.interpolatedMile.set(clampedMile);

      if (this.turnGuidance) {
        const coords = this.turnGuidance.interpolatePointAtMile(pts, clampedMile, canonicalTotal);
        this.interpolatedCoords.set([coords[0], coords[1]]);
        let heading = this.turnGuidance.getRouteTangentBearing(
          pts,
          clampedMile,
          25.0,
          canonicalTotal,
        );
        if (effectiveSpeedKph < 0 || (effectiveSpeedKph === 0 && speed < 0)) {
          heading = normalizeBearing(heading + 180);
        }
        this.interpolatedHeading.set(heading);
      }
    } else {
      const heading = this.currentFix.heading ?? this.interpolatedHeading();
      const rad = heading * DEG_TO_RAD;
      const lat = this.currentFix.latitude;
      const lon = this.currentFix.longitude;
      const cosLat = Math.cos(lat * DEG_TO_RAD);

      const deltaLat = (distanceMeters * Math.cos(rad)) / METERS_PER_DEG_LAT;
      const deltaLon =
        Math.abs(cosLat) < MIN_COS_LAT
          ? 0
          : (distanceMeters * Math.sin(rad)) / (METERS_PER_DEG_LAT * cosLat);

      this.interpolatedCoords.set([lat + deltaLat, lon + deltaLon]);
    }
  }
}
