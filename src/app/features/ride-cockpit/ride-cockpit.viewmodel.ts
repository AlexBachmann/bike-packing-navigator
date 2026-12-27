import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { Climb, ClimbMiniProfile, buildClimbMiniProfile } from '../../data/models/elevation.model';
import { DownloadProgress } from '../../data/models/pmtiles.model';
import { TurnCue, SimulatorMode } from '../../data/models/ride-cockpit.model';
import { GpsState } from '../../data/models/waypoint.model';
import { calculateDeflectionAngle, interpolateTrackPointAtMile } from '../../data/math/geo-math';
import { computeSolarTimes } from '../../data/math/solar-math';
import { KM_PER_MILE, MILES_PER_KM, formatDurationHours } from '../../data/math/units';
import { FileIoService } from '../../system/hardware/file-io.service';
import { getRasterBaselineStyle, getVectorStyleSpec } from '../../system/map/map-styles.factory';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { AudioAlertService } from '../../framework/navigation/audio-alert.service';
import { ClimbAttemptTrackerService } from '../../framework/navigation/climb-attempt-tracker.service';
import { DeadReckoningService } from '../../framework/navigation/dead-reckoning.service';
import { GpsSimulatorService } from '../../framework/navigation/gps-simulator.service';
import {
  ProximityAlert,
  computeProximityAlerts
} from '../../framework/navigation/proximity-alert.service';
import { RideRecordingService } from '../../framework/navigation/ride-recording.service';
import { TurnGuidanceService } from '../../framework/navigation/turn-guidance.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';

export interface SolarCockpitStatus {
  isDaylight: boolean;
  remainingMinutes: number;
  label: string;
  isNightfallWarning: boolean;
  polarDay: boolean;
  polarNight: boolean;
}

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
  etaRemainingFormatted?: string;
  fastestRecordFormatted?: string;
  chasingRank?: number;
  chasingTimeFormatted?: string;
  totalRanked?: number;
  isRecordPace?: boolean;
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
 * turn/proximity/nightfall chimes, solar/night HUD state, live grade/VAM,
 * breadcrumb recording, vector cache gating (awaiting `pmtilesStorage.ready`),
 * and UI simulator controls.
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
  readonly rideRecording = inject(RideRecordingService);
  readonly fileIo = inject(FileIoService);
  readonly weather = inject(WeatherService, { optional: true });
  readonly etaPhysics = inject(EtaPhysicsService, { optional: true });
  readonly climbTracker = inject(ClimbAttemptTrackerService, { optional: true });
  readonly toast = inject(ToastService, { optional: true });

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

  // Simulator modal UI state (backed by single-source-of-truth GpsSimulatorService)
  readonly isSimulatorOpen = signal<boolean>(false);
  readonly simMode = this.gpsSimulator.mode;
  readonly simSpeedInput = this.gpsSimulator.speedKph;
  readonly simPowerInput = this.gpsSimulator.powerWatts;
  readonly simTimeScale = this.gpsSimulator.timeScale;
  readonly simPreviewSpeedKph = this.gpsSimulator.previewSpeedKph;
  readonly simElapsedSeconds = this.gpsSimulator.elapsedSimSeconds;

  // Recording state exposed to cockpit controls and 3D map overlay
  readonly isRecording = this.rideRecording.isRecording;
  readonly recordedPoints = this.rideRecording.points;
  readonly recordedDistanceKm = this.rideRecording.recordedDistanceKm;

  private destroyed = false;
  private lastChimedTurnMile: number | null = null;
  private readonly lastChimedPlaceIds = new Set<string>();
  private hasPlayedNightfallChime = false;
  private lastAudioRouteId: string | null = null;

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

  readonly solarStatus = computed<SolarCockpitStatus>(() => {
    const coords = this.effectiveCoords();
    const rawPts = this.routeService.trackPoints();
    const lat = coords ? coords[0] : (rawPts[0]?.[0] ?? 40);
    const lon = coords ? coords[1] : (rawPts[0]?.[1] ?? -105);
    const simClock =
      this.gpsSimulator.running() &&
      typeof this.gpsSimulator.simulatedClockMs === 'function' &&
      this.gpsSimulator.simulatedClockMs() > 0
        ? this.gpsSimulator.simulatedClockMs()
        : Date.now();
    const now = new Date(simClock);
    const solar = computeSolarTimes(lat, lon, now);

    if (solar.polarDay) {
      return {
        isDaylight: true,
        remainingMinutes: 1440,
        label: '☀️ 24h daylight',
        isNightfallWarning: false,
        polarDay: true,
        polarNight: false
      };
    }

    if (solar.polarNight) {
      return {
        isDaylight: false,
        remainingMinutes: 0,
        label: '🌙 Polar night',
        isNightfallWarning: false,
        polarDay: false,
        polarNight: true
      };
    }

    if (solar.isDaylight) {
      const rem = solar.daylightRemainingMinutes;
      return {
        isDaylight: true,
        remainingMinutes: rem,
        label: `☀️ ${formatDurationHours(rem / 60)} daylight`,
        isNightfallWarning: rem > 0 && rem <= 30,
        polarDay: false,
        polarNight: false
      };
    }

    const minutesToDawn = solar.nextSunriseDate
      ? Math.max(0, Math.round((solar.nextSunriseDate.getTime() - now.getTime()) / 60_000))
      : 0;
    return {
      isDaylight: false,
      remainingMinutes: 0,
      label: `🌙 Dawn in ${formatDurationHours(minutesToDawn / 60)}`,
      isNightfallWarning: false,
      polarDay: false,
      polarNight: false
    };
  });

  readonly isNightHudActive = computed<boolean>(() => {
    const mode = this.settings.nightHudMode();
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return !this.solarStatus().isDaylight;
  });

  readonly liveGradePercent = computed<number>(() => {
    const pts = this.routeService.trackPoints();
    if (pts.length < 2) return 0;
    const totalMiles = pts[pts.length - 1][4];
    if (totalMiles <= 0) return 0;

    const mile = this.effectiveMile();
    const mA = Math.max(0, mile - 0.05);
    const mB = Math.min(totalMiles, mile + 0.05);
    const spanMeters = (mB - mA) * KM_PER_MILE * 1000;
    if (spanMeters < 20) return 0;

    const pA = interpolateTrackPointAtMile(mA, pts);
    const pB = interpolateTrackPointAtMile(mB, pts);
    if (!pA || !pB) return 0;

    const grade = ((pB.ele - pA.ele) / spanMeters) * 100;
    const clamped = Math.max(-35, Math.min(35, grade));
    return Math.round(clamped * 10) / 10;
  });

  readonly liveVamMph = computed<number>(() => {
    const grade = this.liveGradePercent();
    const speedKph = this.currentSpeedKph();
    if (grade <= 0.5 || speedKph <= 0.5) return 0;
    return Math.round(speedKph * 1000 * (grade / 100));
  });

  readonly nextWaterSummary = computed<string | null>(() => {
    const mile = this.effectiveMile();
    const places = this.routeService.places();
    let bestDelta = Number.POSITIVE_INFINITY;
    for (const p of places) {
      if (p.category !== 'water') continue;
      const delta = (p.route_mile ?? 0) - mile;
      if (delta >= -0.05 && delta < bestDelta) {
        bestDelta = Math.max(0, delta);
      }
    }
    if (!Number.isFinite(bestDelta)) return null;
    return this.unit() === 'km'
      ? `💧 ${(bestDelta * KM_PER_MILE).toFixed(1)} km`
      : `💧 ${bestDelta.toFixed(1)} mi`;
  });

  readonly nextTownSummary = computed<string | null>(() => {
    const mile = this.effectiveMile();
    const places = this.routeService.places();
    let bestPlaceName = '';
    let bestDelta = Number.POSITIVE_INFINITY;
    for (const p of places) {
      if (p.category !== 'town') continue;
      const delta = (p.route_mile ?? 0) - mile;
      if (delta >= -0.05 && delta < bestDelta) {
        bestDelta = Math.max(0, delta);
        bestPlaceName = p.name;
      }
    }
    if (!Number.isFinite(bestDelta)) return null;
    const dist = this.unit() === 'km'
      ? `${(bestDelta * KM_PER_MILE).toFixed(1)} km`
      : `${bestDelta.toFixed(1)} mi`;
    return bestPlaceName ? `🏘️ ${dist} · ${bestPlaceName}` : `🏘️ ${dist}`;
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
    this.etaPhysics?.cacheVersion();
    this.climbTracker?.activeElapsedSeconds();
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

    let etaRemainingFormatted: string | undefined;
    let fastestRecordFormatted: string | undefined;
    let chasingRank: number | undefined;
    let chasingTimeFormatted: string | undefined;
    let totalRanked: number | undefined;
    let isRecordPace: boolean | undefined;

    if (this.etaPhysics && this.climbTracker) {
      const remStats = this.etaPhysics.getClimbPhysicsStats(mile, climb.endMile);
      const fullStats = this.etaPhysics.getClimbPhysicsStats(climb.startMile, climb.endMile);
      const speedKph = this.currentSpeedKph();
      const liveSpeed = !this.isGpsOff() && speedKph >= 1.5 ? speedKph : null;
      const predHere =
        liveSpeed !== null
          ? this.etaPhysics.getPredictedSpeedAtMileKmh(mile, this.routeService.totalDistanceMiles)
          : null;
      const ch = this.climbTracker.buildChallengeForClimb({
        climb,
        currentMile: mile,
        baseRemainingSeconds: remStats.estimatedSeconds,
        baseElapsedSpanSeconds: Math.max(0, fullStats.estimatedSeconds - remStats.estimatedSeconds),
        liveSpeedKph: liveSpeed,
        predictedSpeedAtLocationKmh: predHere
      });
      if (ch) {
        etaRemainingFormatted = ch.estimatedRemainingFormatted;
        fastestRecordFormatted = ch.fastestRecord.timeFormatted;
        chasingRank = ch.chasingTarget.rank;
        chasingTimeFormatted = ch.chasingTarget.timeFormatted;
        totalRanked = ch.totalRanked;
        isRecordPace = ch.chasingTarget.isRecordPace;
      }
    }

    return {
      climbId: climb.id,
      name: climb.name,
      remainingMiles,
      remainingKm,
      remainingFormatted,
      gradePercent: climb.avgGradePercent,
      progressPercent,
      miniProfile: buildClimbMiniProfile(climb, pts, mile, true),
      etaRemainingFormatted,
      fastestRecordFormatted,
      chasingRank,
      chasingTimeFormatted,
      totalRanked,
      isRecordPace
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
    // Initialize lastAudioRouteId before chime effects so initial route load
    // never clears latches after the first proximity/turn chime fires.
    this.lastAudioRouteId = this.activeRouteId();

    // Check vector cache, load turns/recordings, and reset audio latches whenever active route changes.
    effect(() => {
      const routeId = this.activeRouteId();
      if (routeId) {
        untracked(() => {
          if (routeId !== this.lastAudioRouteId) {
            this.lastAudioRouteId = routeId;
            this.lastChimedTurnMile = null;
            this.lastChimedPlaceIds.clear();
            this.hasPlayedNightfallChime = false;
          }
          void this.checkVectorCache(routeId);
          void this.rideRecording.loadRoute(routeId);
          this.routeService.loadTurns(routeId);
        });
      }
    });

    // Upgrade simulator track automatically when road-snapped guidance-track.json finishes loading.
    effect(() => {
      const hasGuidance = this.routeService.hasGuidanceTrack();
      const guidance = this.routeService.guidanceTrackPoints();
      if (hasGuidance && guidance.length >= 2) {
        untracked(() => {
          this.gpsSimulator.setTrackPoints(guidance);
        });
      }
    });

    // Always feed deviation (including 0m) to AudioAlertService so returning on-course resets the latch.
    effect(() => {
      const status = this.offCourseStatus();
      untracked(() => {
        void this.audioAlert.processDistance(status.distanceMeters);
      });
    });

    // Deduped turn chime trigger
    effect(() => {
      const cue = this.turnCue();
      if (!cue) return;
      untracked(() => {
        const cueKey = typeof cue.turnMile === 'number'
          ? cue.turnMile
          : this.effectiveMile() + cue.distanceMeters / (KM_PER_MILE * 1000);
        if (this.lastChimedTurnMile === null || Math.abs(cueKey - this.lastChimedTurnMile) > 0.05) {
          this.lastChimedTurnMile = cueKey;
          void this.audioAlert.playTurnChime(cue.direction);
        }
      });
    });

    // Deduped proximity chime trigger
    effect(() => {
      const alerts = this.proximityAlerts();
      if (alerts.length === 0) return;
      untracked(() => {
        for (const alert of alerts) {
          if (!this.lastChimedPlaceIds.has(alert.id)) {
            this.lastChimedPlaceIds.add(alert.id);
            void this.audioAlert.playProximityChime(String(alert.category));
          }
        }
      });
    });

    // One-shot nightfall warning chime (< 30 min daylight remaining)
    effect(() => {
      const solar = this.solarStatus();
      untracked(() => {
        if (solar.isNightfallWarning && !this.hasPlayedNightfallChime) {
          this.hasPlayedNightfallChime = true;
          void this.audioAlert.playNightfallChime();
        } else if (solar.remainingMinutes > 35) {
          this.hasPlayedNightfallChime = false;
        }
      });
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

  toggleNightHudMode(): void {
    const cur = this.settings.nightHudMode();
    const next = cur === 'auto' ? 'on' : cur === 'on' ? 'off' : 'auto';
    this.settings.setNightHudMode(next);
  }

  toggleRecording(): void {
    const routeId = this.activeRouteId();
    if (!routeId) return;
    if (this.rideRecording.isRecording()) {
      this.rideRecording.pause();
    } else {
      this.rideRecording.start(routeId);
    }
  }

  async clearRecording(): Promise<void> {
    const routeId = this.activeRouteId();
    if (!routeId) return;
    await this.rideRecording.clear(routeId);
  }

  exportRecordedGpx(): boolean {
    const gpx = this.rideRecording.exportGpx(this.routeTitle());
    const slug = (this.activeRouteId() || 'ride').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    const ok = this.fileIo.downloadTextFile(`${slug}-recorded.gpx`, gpx, 'application/gpx+xml');
    if (ok) {
      this.toast?.showSuccess('Recorded GPX track exported');
    }
    return ok;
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

  setSimMode(mode: SimulatorMode): void {
    if (typeof this.gpsSimulator.setMode === 'function') {
      this.gpsSimulator.setMode(mode);
    }
  }

  setSimSpeed(kph: number): void {
    const clamped = Number.isFinite(kph) ? Math.max(0, kph) : 0;
    this.gpsSimulator.setSpeed(clamped);
  }

  setSimPower(watts: number): void {
    if (typeof this.gpsSimulator.setPower === 'function') {
      this.gpsSimulator.setPower(watts);
    }
  }

  setSimTimeScale(scale: number): void {
    if (typeof this.gpsSimulator.setTimeScale === 'function') {
      this.gpsSimulator.setTimeScale(scale);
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
    this.gpsSimulator.start(undefined, pts);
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
