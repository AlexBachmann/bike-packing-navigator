import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { Climb, ClimbMiniProfile, buildClimbMiniProfile } from '../../data/models/elevation.model';
import { DownloadProgress } from '../../data/models/pmtiles.model';
import { TurnCue } from '../../data/models/ride-cockpit.model';
import { GpsState } from '../../data/models/waypoint.model';
import { calculateDeflectionAngle, interpolateTrackPointAtMile } from '../../data/math/geo-math';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { getRasterBaselineStyle, getVectorStyleSpec } from '../../system/map/map-styles.factory';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { AudioAlertService } from '../../framework/navigation/audio-alert.service';
import { DeadReckoningService } from '../../framework/navigation/dead-reckoning.service';
import { GpsSimulatorService } from '../../framework/navigation/gps-simulator.service';
import {
  ProximityAlert,
  computeProximityAlerts
} from '../../framework/navigation/proximity-alert.service';
import { TurnGuidanceService } from '../../framework/navigation/turn-guidance.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';

export interface OffCourseAlertStatus {
  isOffCourse: boolean;
  distanceMeters: number;
  displayText: string;
  returnBearingDeg: number;
}

export interface ActiveClimbStatus {
  climbId: string;
  name: string;
  remainingMiles: number;
  remainingKm: number;
  remainingFormatted: string;
  gradePercent: number;
  progressPercent: number;
  miniProfile: ClimbMiniProfile;
}

export function formatCockpitSpeed(speedKph: number, unit: 'miles' | 'km'): string {
  const cleanSpeed = Math.max(0, Number.isFinite(speedKph) ? speedKph : 0);
  if (unit === 'km') {
    return `${cleanSpeed.toFixed(0)} km/h`;
  }
  return `${(cleanSpeed * MILES_PER_KM).toFixed(1)} mph`;
}

/**
 * Component-scoped ViewModel for the 3D Ride Navigation Cockpit.
 * Holds all cockpit telemetry, off-course audio monitoring (including reset at 0m),
 * vector cache gating (awaiting `pmtilesStorage.ready`), and UI simulator controls.
 */
@Injectable()
export class RideCockpitViewModel implements OnDestroy {
  readonly routeService = inject(RouteDataService);
  readonly routeManifest = inject(RouteManifestService, { optional: true });
  readonly settings = inject(SettingsService);
  readonly pmtilesStorage = inject(PmtilesStorageService);
  readonly turnGuidance = inject(TurnGuidanceService);
  readonly gpsSimulator = inject(GpsSimulatorService);
  readonly audioAlert = inject(AudioAlertService);
  readonly deadReckoning = inject(DeadReckoningService);

  // Inputs bound by the thin RideCockpitComponent
  readonly currentMile = signal<number>(0);
  readonly unit = signal<'miles' | 'km'>('miles');
  readonly gpsState = signal<GpsState | null>(null);

  // Vector cache & download state
  readonly isVectorCached = signal<boolean>(false);
  readonly isCheckingCache = signal<boolean>(false);
  readonly isDownloadingVector = signal<boolean>(false);
  readonly downloadProgressPercent = signal<number>(0);
  readonly downloadError = signal<string | null>(null);

  // Simulator modal UI state
  readonly isSimulatorOpen = signal<boolean>(false);
  readonly simSpeedInput = signal<number>(15);

  private destroyed = false;

  readonly activeRouteId = computed<string | null>(() => {
    return this.routeService.activeRouteId() || this.settings.selectedRouteKey() || null;
  });

  readonly routeTitle = computed<string>(() => {
    const manifest = this.routeManifest?.activeRouteSummary();
    return manifest?.name || this.activeRouteId() || 'Active Route';
  });

  readonly estimatedSize = computed<string>(() => {
    const id = this.activeRouteId();
    return id ? this.pmtilesStorage.getEstimatedSize(id) : '~25 MB';
  });

  readonly isDownloading = computed<boolean>(() => {
    const id = this.activeRouteId();
    const active = id ? this.pmtilesStorage.activeDownloads()[id]?.status === 'downloading' : false;
    return active || this.isDownloadingVector();
  });

  readonly downloadPercentage = computed<number>(() => {
    const id = this.activeRouteId();
    const dp = id ? this.pmtilesStorage.activeDownloads()[id] : undefined;
    return dp?.percentage ?? this.downloadProgressPercent();
  });

  readonly isGpsOff = computed<boolean>(() => {
    return !this.gpsState()?.enabled && !this.gpsSimulator.running();
  });

  readonly isGpsActive = computed<boolean>(() => !this.isGpsOff());

  readonly effectiveMile = computed<number>(() => {
    if (this.deadReckoning.isTracking() && this.deadReckoning.isMoving()) {
      return this.deadReckoning.interpolatedMile();
    }
    if (this.gpsSimulator.running()) {
      return this.gpsSimulator.simulatedMile();
    }
    const gps = this.gpsState();
    if (gps && gps.enabled && gps.projection?.projectedRouteMile !== undefined) {
      return gps.projection.exactProjectedMile ?? gps.projection.projectedRouteMile;
    }
    return this.currentMile();
  });

  readonly effectiveCoords = computed<[number, number] | null>(() => {
    if (this.deadReckoning.isTracking() && this.deadReckoning.isMoving()) {
      const coords = this.deadReckoning.interpolatedCoords();
      if (coords) return coords;
    }
    if (this.gpsSimulator.running()) {
      const coords = this.gpsSimulator.simulatedCoords();
      if (coords) return [coords[0], coords[1]];
    }
    const gps = this.gpsState();
    if (gps && gps.enabled && gps.latitude !== null && gps.longitude !== null) {
      return [gps.latitude, gps.longitude];
    }

    const rawPts = this.routeService.trackPoints();
    const guidance = this.routeService.guidanceTrackPoints();
    const pts = guidance.length > 0 ? guidance : rawPts;
    if (!pts.length) return null;

    const rawTotal = rawPts.length > 0 ? rawPts[rawPts.length - 1][4] : this.routeService.totalDistanceMiles;
    const interpolated = interpolateTrackPointAtMile(this.effectiveMile(), pts, rawTotal);
    return interpolated ? [interpolated.lat, interpolated.lon] : null;
  });

  readonly effectiveHeading = computed<number>(() => {
    if (this.deadReckoning.isTracking() && this.deadReckoning.isMoving()) {
      return this.deadReckoning.interpolatedHeading();
    }
    if (this.gpsSimulator.running()) {
      return this.gpsSimulator.simulatedHeading();
    }
    const gps = this.gpsState();
    if (gps && gps.enabled && typeof gps.heading === 'number' && Number.isFinite(gps.heading)) {
      return ((gps.heading % 360) + 360) % 360;
    }
    return this.getForwardTrackBearing(this.effectiveMile());
  });

  readonly currentSpeedKph = computed<number>(() => {
    if (this.gpsSimulator.running()) {
      return this.gpsSimulator.simulatedSpeedKph();
    }
    if (this.deadReckoning.isTracking()) {
      return this.deadReckoning.speedKph();
    }
    const gps = this.gpsState();
    if (gps && gps.enabled && typeof gps.speedKph === 'number' && Number.isFinite(gps.speedKph)) {
      return gps.speedKph;
    }
    return 0;
  });

  readonly displaySpeedValue = computed<string>(() => {
    const cleanSpeed = Number.isFinite(this.currentSpeedKph()) ? Math.max(0, this.currentSpeedKph()) : 0;
    return this.unit() === 'km'
      ? cleanSpeed.toFixed(0)
      : (cleanSpeed * MILES_PER_KM).toFixed(1);
  });

  readonly displaySpeedUnit = computed<string>(() => {
    return this.unit() === 'km' ? 'km/h' : 'mph';
  });

  readonly displaySpeedText = computed<string>(() => {
    return formatCockpitSpeed(this.currentSpeedKph(), this.unit());
  });

  readonly effectivePosition = computed(() => {
    const coords = this.effectiveCoords();
    return {
      lat: coords ? coords[0] : 0,
      lon: coords ? coords[1] : 0,
      heading: this.effectiveHeading(),
      speedKph: this.currentSpeedKph(),
      mile: this.effectiveMile()
    };
  });

  readonly turnCue = computed<TurnCue | null>(() => {
    const mile = this.effectiveMile();
    const rawPts = this.routeService.trackPoints();
    const guidance = this.routeService.guidanceTrackPoints();
    const pts = guidance.length >= 3 ? guidance : rawPts;
    if (pts.length < 3) return null;
    return this.turnGuidance.computeTurnAhead(mile, pts, this.unit(), this.routeService.turns());
  });

  readonly activeClimb = computed<Climb | null>(() => {
    const mile = this.effectiveMile();
    const climbs = this.routeService.climbs();
    if (!climbs.length) return null;
    return climbs.find((c) => mile >= c.startMile && mile <= c.endMile) || null;
  });

  readonly climbStatus = computed<ActiveClimbStatus | null>(() => {
    const climb = this.activeClimb();
    if (!climb) return null;
    const mile = this.effectiveMile();
    const u = this.unit();
    const pts = this.routeService.trackPoints();

    const remainingMiles = Math.max(0, climb.endMile - mile);
    const remainingKm = remainingMiles * KM_PER_MILE;
    const span = climb.endMile - climb.startMile || 1;
    const progressPercent = Math.min(100, Math.max(0, ((mile - climb.startMile) / span) * 100));

    const remainingFormatted = u === 'km'
      ? (remainingKm < 1 ? `${Math.round(remainingKm * 1000)} m` : `${remainingKm.toFixed(1)} km`)
      : (remainingMiles < 0.1 ? `${Math.round(remainingMiles * 5280)} ft` : `${remainingMiles.toFixed(1)} mi`);

    return {
      climbId: climb.id,
      name: climb.name,
      remainingMiles,
      remainingKm,
      remainingFormatted,
      gradePercent: climb.avgGradePercent,
      progressPercent,
      miniProfile: buildClimbMiniProfile(climb, pts, mile, true)
    };
  });

  readonly offCourseStatus = computed<OffCourseAlertStatus>(() => {
    const coords = this.effectiveCoords();
    if (!coords) {
      return { isOffCourse: false, distanceMeters: 0, displayText: '', returnBearingDeg: 0 };
    }
    const [lat, lon] = coords;
    if (lat === 0 && lon === 0) {
      return { isOffCourse: false, distanceMeters: 0, displayText: '', returnBearingDeg: 0 };
    }
    const projection = this.routeService.projectOntoRoute(lat, lon);
    if (!projection) {
      return { isOffCourse: false, distanceMeters: 0, displayText: '', returnBearingDeg: 0 };
    }

    const deviationMeters = projection.exactDistanceMeters ?? projection.distanceKm * 1000;
    const isAlerted = this.audioAlert.isAlerted();
    const isOffCourse =
      deviationMeters > AudioAlertService.OFF_COURSE_THRESHOLD_METERS ||
      (isAlerted && deviationMeters > AudioAlertService.HYSTERESIS_RESET_THRESHOLD_METERS);

    const nearest = projection.nearestPointOnTrail;
    const returnBearing = nearest
      ? this.turnGuidance.calculateBearing(lat, lon, nearest.lat, nearest.lon)
      : 0;

    let displayText = '';
    if (isOffCourse) {
      if (this.unit() === 'km') {
        displayText = deviationMeters >= 1000
          ? `⚠️ Off Route: ${(deviationMeters / 1000).toFixed(1)} km`
          : `⚠️ Off Route: ${Math.round(deviationMeters)} m`;
      } else {
        const yards = Math.round(deviationMeters * 1.09361);
        displayText = yards >= 1760
          ? `⚠️ Off Route: ${(yards / 1760).toFixed(1)} mi`
          : `⚠️ Off Route: ${yards} yd`;
      }
    }

    return {
      isOffCourse,
      distanceMeters: deviationMeters,
      displayText,
      returnBearingDeg: returnBearing
    };
  }, {
    equal: (a, b) =>
      a.isOffCourse === b.isOffCourse &&
      Math.abs(a.distanceMeters - b.distanceMeters) < 0.1 &&
      a.displayText === b.displayText &&
      Math.abs(a.returnBearingDeg - b.returnBearingDeg) < 0.1
  });

  readonly relativeReturnAngle = computed<number>(() => {
    return calculateDeflectionAngle(
      this.effectiveHeading(),
      this.offCourseStatus().returnBearingDeg
    );
  });

  readonly proximityAlerts = computed<ProximityAlert[]>(() => {
    return computeProximityAlerts(
      this.effectiveMile(),
      this.routeService.places(),
      this.unit(),
      this.effectiveCoords()
    );
  });

  constructor() {
    // Always feed deviation (including 0m) to AudioAlertService so returning on-course resets the latch.
    effect(() => {
      const status = this.offCourseStatus();
      untracked(() => {
        void this.audioAlert.processDistance(status.distanceMeters);
      });
    });

    // Check vector cache and load turns whenever active route changes.
    effect(() => {
      const routeId = this.activeRouteId();
      if (routeId) {
        untracked(() => {
          void this.checkVectorCache(routeId);
          this.routeService.loadTurns(routeId);
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
  }

  bindInputs(currentMile: number, unit: 'miles' | 'km', gpsState: GpsState | null): void {
    this.currentMile.set(currentMile);
    this.unit.set(unit);
    this.gpsState.set(gpsState);
  }

  async checkVectorCache(routeId?: string): Promise<boolean> {
    const id = routeId || this.activeRouteId();
    if (!id) {
      if (!this.destroyed) {
        this.isVectorCached.set(false);
        this.isCheckingCache.set(false);
      }
      return false;
    }

    this.isCheckingCache.set(true);
    try {
      await this.pmtilesStorage.ready;
      if (this.destroyed) return false;

      const cached =
        this.pmtilesStorage.isRouteCachedSync(id) ||
        (await this.pmtilesStorage.isRouteCached(id));
      if (this.destroyed) return false;

      this.isVectorCached.set(cached);
      return cached;
    } catch {
      if (!this.destroyed) {
        this.isVectorCached.set(false);
      }
      return false;
    } finally {
      if (!this.destroyed) {
        this.isCheckingCache.set(false);
      }
    }
  }

  async downloadVectorMap(): Promise<boolean> {
    const routeId = this.activeRouteId();
    if (!routeId || this.destroyed) return false;

    this.isDownloadingVector.set(true);
    this.downloadError.set(null);
    this.downloadProgressPercent.set(0);

    try {
      await this.pmtilesStorage.downloadRoute(routeId, undefined, (progress: DownloadProgress) => {
        if (!this.destroyed) {
          this.downloadProgressPercent.set(progress.percentage);
        }
      });
      if (this.destroyed) return false;
      this.isVectorCached.set(true);
      this.isDownloadingVector.set(false);
      return true;
    } catch (err) {
      if (!this.destroyed) {
        const msg = err instanceof Error ? err.message : 'Download failed. Please verify your connection.';
        this.downloadError.set(msg);
        this.isDownloadingVector.set(false);
      }
      return false;
    }
  }

  async resolveStyleSpec(routeId: string | null, isCached: boolean) {
    const style = this.settings.mapStyle();
    if (routeId && isCached) {
      try {
        return await getVectorStyleSpec(style, routeId, this.pmtilesStorage, true);
      } catch {
        return getRasterBaselineStyle(style);
      }
    }
    return getRasterBaselineStyle(style);
  }

  setPitch(pitch: number): number {
    return Math.max(50, Math.min(60, pitch));
  }

  toggleSimulatorModal(): void {
    this.isSimulatorOpen.update((v) => !v);
  }

  setSimSpeed(kph: number): void {
    const clamped = Number.isFinite(kph) ? Math.max(0, kph) : 0;
    this.simSpeedInput.set(clamped);
    if (this.gpsSimulator.running()) {
      this.gpsSimulator.setSpeed(clamped);
    }
  }

  toggleSimulation(): number | null {
    if (this.gpsSimulator.running()) {
      const stopMile = this.gpsSimulator.simulatedMile();
      this.gpsSimulator.stop();
      return stopMile;
    }

    const rawPts = this.routeService.trackPoints();
    const guidance = this.routeService.guidanceTrackPoints();
    const pts = guidance.length >= 2 ? guidance : rawPts;
    if (pts.length >= 2) {
      this.gpsSimulator.setTrackPoints(pts);
    }
    this.gpsSimulator.seek(this.currentMile());
    this.gpsSimulator.start(this.simSpeedInput(), pts);
    return null;
  }

  resetSimulation(): number {
    this.gpsSimulator.reset();
    return this.gpsSimulator.simulatedMile();
  }

  private getForwardTrackBearing(mile: number): number {
    const rawPoints = this.routeService.trackPoints();
    const guidance = this.routeService.guidanceTrackPoints();
    const points = guidance.length >= 2 ? guidance : rawPoints;
    if (points.length < 2) return 0;
    const rawTotal = rawPoints.length > 0 ? rawPoints[rawPoints.length - 1][4] : undefined;
    return this.turnGuidance.getRouteTangentBearing(points, mile, 25.0, rawTotal);
  }
}
