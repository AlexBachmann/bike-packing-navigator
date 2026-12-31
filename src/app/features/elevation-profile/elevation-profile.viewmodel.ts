import { Injectable, computed, inject, signal } from '@angular/core';
import {
  FEET_PER_METER,
  KM_PER_MILE,
  METERS_PER_MILE,
  MILES_PER_KM,
  formatDurationSeconds,
} from '../../data/math/units';
import { generateClimbZwoXml } from '../../data/math/zwift-zwo';
import {
  Climb,
  ClimbFilterMode,
  ClimbMiniProfile,
  ElevationScrubData,
  MountainPass,
  ProfileWindowMode,
  SvgPoint,
  UpcomingClimb,
  buildClimbMiniProfile,
} from '../../data/models/elevation.model';
import { DistanceUnit, isPhysicsPaceMode } from '../../data/models/settings.model';
import { ClimbWeatherForecast } from '../../data/models/weather.model';
import { ToastService } from '../../framework/notifications/toast.service';
import { ClimbAttemptTrackerService } from '../../framework/navigation/climb-attempt-tracker.service';
import { GeolocationService } from '../../framework/navigation/geolocation.service';
import { GpsSimulatorService } from '../../framework/navigation/gps-simulator.service';
import { EmpiricalDataService } from '../../framework/empirical/empirical-data.service';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';
import { FileIoService } from '../../system/hardware/file-io.service';

export interface ElevationGradientStop {
  offset: string;
  color: string;
}

export interface SurfaceStripSegment {
  x: number;
  width: number;
  color: string;
  label: string;
}

function surfaceToColorAndLabel(roadClass: string, surface: string, tracktype: string): { color: string; label: string } {
  const s = (surface || '').toLowerCase();
  const rc = (roadClass || '').toLowerCase();
  const tt = (tracktype || '').toLowerCase();

  if (['asphalt', 'paved', 'concrete'].includes(s) || ['primary', 'secondary', 'tertiary'].includes(rc)) {
    return { color: '#64748b', label: 'Paved' };
  }
  if (['fine_gravel', 'compacted', 'gravel'].includes(s) || tt === 'grade1' || tt === 'grade2') {
    return { color: '#f59e0b', label: 'Gravel' };
  }
  if (['path', 'footway', 'cycleway', 'singletrack'].includes(rc) || s === 'trail') {
    return { color: '#10b981', label: 'Singletrack' };
  }
  if (['dirt', 'earth', 'ground', 'clay', 'mud', 'unpaved'].includes(s) || tt === 'grade3' || tt === 'grade4' || tt === 'grade5') {
    return { color: '#b45309', label: 'Dirt/Track' };
  }
  return { color: '#334155', label: 'Mixed' };
}

@Injectable()
export class ElevationProfileViewModel {
  private readonly settings = inject(SettingsService);
  private readonly etaPhysics = inject(EtaPhysicsService);
  private readonly routeService = inject(RouteDataService);
  readonly weatherService = inject(WeatherService);
  private readonly climbTracker = inject(ClimbAttemptTrackerService, { optional: true });
  private readonly empirical = inject(EmpiricalDataService, { optional: true });
  private readonly geolocation = inject(GeolocationService, { optional: true });
  private readonly gpsSimulator = inject(GpsSimulatorService, { optional: true });
  private readonly fileIo = inject(FileIoService, { optional: true });
  private readonly toast = inject(ToastService, { optional: true });

  // Inputs mirrored as writable signals so the presentation component binds cleanly
  readonly currentMile = signal<number>(0);
  readonly unit = signal<DistanceUnit>('miles');
  readonly avgSpeedMph = signal<number>(10.5);
  readonly riderPowerWatts = signal<number>(100);
  readonly passesInput = signal<MountainPass[] | null>(null);
  readonly climbsInput = signal<Climb[] | null>(null);

  // UI & interaction state
  readonly zoomMode = signal<ProfileWindowMode>('next50');
  readonly customWindow = signal<{ start: number; end: number; label?: string } | null>(null);
  readonly climbFilter = signal<ClimbFilterMode>('upcoming');
  readonly scrubData = signal<ElevationScrubData | null>(null);
  readonly scrubX = signal<number | null>(null);
  readonly scrubY = signal<number | null>(null);
  readonly isPinned = signal<boolean>(false);
  readonly popupSide = signal<'left' | 'right'>('right');
  readonly isWeatherExpanded = signal<boolean>(false);
  readonly expandedClimbWeatherId = signal<string | null>(null);

  // SVG canvas dimensions
  readonly svgWidth = 800;
  readonly svgHeight = 240;
  readonly padLeft = 46;
  readonly padRight = 16;
  readonly padTop = 24;
  readonly padBottom = 32;

  readonly isPowerMode = computed(() => isPhysicsPaceMode(this.settings.paceMode()));

  readonly dynamicPasses = computed<MountainPass[]>(() => {
    const fromInput = this.passesInput();
    if (fromInput && fromInput.length > 0) return fromInput;
    return this.routeService.passes ? this.routeService.passes() : [];
  });

  readonly dynamicClimbs = computed<Climb[]>(() => {
    const fromInput = this.climbsInput();
    if (fromInput && fromInput.length > 0) return fromInput;
    return this.routeService.climbs ? this.routeService.climbs() : [];
  });

  readonly activeWindow = computed(() => {
    const custom = this.customWindow();
    if (custom) {
      return { start: custom.start, end: custom.end };
    }

    const curr = this.currentMile();
    const mode = this.zoomMode();
    const totalMiles = this.routeService.totalDistanceMiles;
    const isKm = this.unit() === 'km';

    if (mode === 'full') {
      return { start: 0, end: totalMiles };
    }
    const presets: Record<Exclude<ProfileWindowMode, 'full'>, [number, number]> = {
      next100: [100, 5],
      next50: [50, 2],
      next25: [25, 1],
      next10: [10, 0.5],
    };
    const [rawWindow, rawBuffer] = presets[mode];
    const windowDist = isKm ? rawWindow * MILES_PER_KM : rawWindow;
    const bufferDist = isKm ? rawBuffer * MILES_PER_KM : rawBuffer;
    const start = Math.max(0, curr - bufferDist);
    const end = Math.min(totalMiles, start + windowDist);
    return { start, end };
  });

  /**
   * Mapped surface strip segments aligned horizontally with the SVG chart window.
   */
  readonly surfaceStripSegments = computed<SurfaceStripSegment[]>(() => {
    const intervals =
      typeof this.etaPhysics.surfaceIntervals === 'function'
        ? this.etaPhysics.surfaceIntervals()
        : [];
    if (!intervals || intervals.length === 0) return [];

    const { start, end } = this.activeWindow();
    const startKm = start * KM_PER_MILE;
    const endKm = end * KM_PER_MILE;
    const spanKm = endKm - startKm;
    if (spanKm <= 0.01) return [];

    const drawWidth = this.svgWidth - this.padLeft - this.padRight;
    const raw: SurfaceStripSegment[] = [];

    for (const [segStartKm, segEndKm, roadClass, surface, tracktype] of intervals) {
      if (segEndKm <= startKm || segStartKm >= endKm) continue;
      const clippedStart = Math.max(startKm, segStartKm);
      const clippedEnd = Math.min(endKm, segEndKm);
      const x = this.padLeft + ((clippedStart - startKm) / spanKm) * drawWidth;
      const width = ((clippedEnd - clippedStart) / spanKm) * drawWidth;
      if (width <= 0.2) continue;

      const { color, label } = surfaceToColorAndLabel(roadClass, surface, tracktype);
      const prev = raw[raw.length - 1];
      if (prev && prev.color === color && Math.abs(prev.x + prev.width - x) < 1.5) {
        prev.width = Math.round((prev.width + width) * 10) / 10;
      } else {
        raw.push({
          x: Math.round(x * 10) / 10,
          width: Math.round(width * 10) / 10,
          color,
          label,
        });
      }
    }

    return raw;
  });

  /**
   * Rider elevation linearly interpolated between enclosing track points.
   * Returns `{ meters: 0, feet: 0 }` when no track points are loaded.
   */
  readonly currentRiderEle = computed(() => {
    const curr = this.currentMile();
    const pts = this.routeService.trackPoints();
    if (!pts || pts.length === 0) return { meters: 0, feet: 0 };

    if (pts.length === 1 || curr <= pts[0][4]) {
      const m = Math.round(pts[0][2]);
      return { meters: m, feet: Math.round(m * FEET_PER_METER) };
    }
    const lastIdx = pts.length - 1;
    if (curr >= pts[lastIdx][4]) {
      const m = Math.round(pts[lastIdx][2]);
      return { meters: m, feet: Math.round(m * FEET_PER_METER) };
    }

    let low = 0;
    let high = lastIdx;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (pts[mid][4] <= curr) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const idxA = Math.max(0, low - 1);
    const idxB = Math.min(lastIdx, idxA + 1);
    const span = pts[idxB][4] - pts[idxA][4];
    const t = span <= 1e-9 ? 0 : Math.max(0, Math.min(1, (curr - pts[idxA][4]) / span));
    const interpolatedMeters = pts[idxA][2] + t * (pts[idxB][2] - pts[idxA][2]);
    const eleMeters = Math.round(interpolatedMeters);
    return { meters: eleMeters, feet: Math.round(eleMeters * FEET_PER_METER) };
  });

  /**
   * All un-downsampled track points inside the active window (used for true elevation gain).
   */
  readonly windowTrackPoints = computed<[number, number, number, number, number][]>(() => {
    const rawPoints = this.routeService.trackPoints();
    if (!rawPoints || rawPoints.length === 0) return [];
    const { start, end } = this.activeWindow();
    return rawPoints.filter((pt) => pt[4] >= start && pt[4] <= end);
  });

  readonly chartPoints = computed<SvgPoint[]>(() => {
    const inWindow = this.windowTrackPoints();
    if (inWindow.length === 0) return [];

    const { start, end } = this.activeWindow();
    const windowMiles = Math.max(1, end - start);

    const targetCount = 250;
    const step = Math.max(1, Math.floor(inWindow.length / targetCount));
    const sampled: [number, number, number, number, number][] = [];

    for (let i = 0; i < inWindow.length; i += step) {
      sampled.push(inWindow[i]);
    }
    if (sampled[sampled.length - 1] !== inWindow[inWindow.length - 1]) {
      sampled.push(inWindow[inWindow.length - 1]);
    }

    let minEle = Infinity;
    let maxEle = -Infinity;
    for (const p of sampled) {
      if (p[2] < minEle) minEle = p[2];
      if (p[2] > maxEle) maxEle = p[2];
    }
    minEle = Math.max(0, minEle - 50);
    maxEle = maxEle + 60;
    const eleRange = Math.max(50, maxEle - minEle);

    const drawWidth = this.svgWidth - this.padLeft - this.padRight;
    const drawHeight = this.svgHeight - this.padTop - this.padBottom;
    const result: SvgPoint[] = [];

    for (let i = 0; i < sampled.length; i++) {
      const p = sampled[i];
      const mile = p[4];
      const km = p[3];
      const eleMeters = p[2];
      const eleFeet = Math.round(eleMeters * FEET_PER_METER);

      const x = this.padLeft + ((mile - start) / windowMiles) * drawWidth;
      const y = this.padTop + (1 - (eleMeters - minEle) / eleRange) * drawHeight;

      let grade = 0;
      if (i < sampled.length - 1) {
        const next = sampled[i + 1];
        const distMeters = (next[4] - mile) * METERS_PER_MILE;
        if (distMeters >= 1) {
          const dEle = next[2] - eleMeters;
          grade = Math.round((dEle / distMeters) * 1000) / 10;
        } else {
          // Guard duplicate/near-zero segments against fake grade spikes
          grade = i > 0 ? result[i - 1].gradePercent : 0;
        }
      } else if (i > 0) {
        grade = result[i - 1].gradePercent;
      }

      result.push({
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        mile: Math.round(mile * 10) / 10,
        km: Math.round(km * 10) / 10,
        eleMeters: Math.round(eleMeters),
        eleFeet,
        gradePercent: grade,
      });
    }

    return result;
  });

  readonly linePathD = computed(() => {
    const pts = this.chartPoints();
    if (pts.length < 2) return '';
    return pts.reduce((acc, p, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`, '');
  });

  readonly areaPathD = computed(() => {
    const pts = this.chartPoints();
    if (pts.length < 2) return '';
    const bottomY = this.svgHeight - this.padBottom;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const linePart = pts.reduce((acc, p, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`, '');
    return `${linePart} L ${last.x} ${bottomY} L ${first.x} ${bottomY} Z`;
  });

  /**
   * Grade-colored SVG linearGradient stops with adjacent identical offset% or color stops deduplicated.
   */
  readonly gradientStops = computed<ElevationGradientStop[]>(() => {
    const pts = this.chartPoints();
    if (pts.length === 0) return [];
    const drawWidth = this.svgWidth - this.padLeft - this.padRight;

    const raw: ElevationGradientStop[] = pts.map((p) => {
      const offsetPct = Math.max(
        0,
        Math.min(100, Math.round(((p.x - this.padLeft) / drawWidth) * 100)),
      );
      let color = '#10b981';
      if (p.gradePercent >= 12) {
        color = '#ef4444';
      } else if (p.gradePercent >= 8) {
        color = '#f97316';
      } else if (p.gradePercent >= 4) {
        color = '#eab308';
      } else if (p.gradePercent < -4) {
        color = '#06b6d4';
      }
      return { offset: `${offsetPct}%`, color };
    });

    const deduped: ElevationGradientStop[] = [];
    for (const stop of raw) {
      const prev = deduped[deduped.length - 1];
      if (!prev) {
        deduped.push(stop);
        continue;
      }
      if (prev.offset === stop.offset) {
        deduped[deduped.length - 1] = stop;
        continue;
      }
      if (prev.color === stop.color) {
        continue;
      }
      deduped.push(stop);
    }

    const lastRaw = raw[raw.length - 1];
    if (deduped.length > 0 && deduped[deduped.length - 1].offset !== lastRaw.offset) {
      deduped.push(lastRaw);
    }

    return deduped;
  });

  /**
   * True elevation statistics calculated across ALL un-downsampled points inside the active window.
   */
  readonly chartStats = computed(() => {
    const pts = this.windowTrackPoints();
    if (pts.length === 0) {
      return { minMeters: 0, maxMeters: 0, minFeet: 0, maxFeet: 0, gainMeters: 0, gainFeet: 0 };
    }

    let minM = Infinity;
    let maxM = -Infinity;
    let gainM = 0;

    for (let i = 0; i < pts.length; i++) {
      const ele = pts[i][2];
      if (ele < minM) minM = ele;
      if (ele > maxM) maxM = ele;

      if (i > 0 && ele > pts[i - 1][2]) {
        gainM += ele - pts[i - 1][2];
      }
    }

    return {
      minMeters: Math.round(minM),
      maxMeters: Math.round(maxM),
      minFeet: Math.round(minM * FEET_PER_METER),
      maxFeet: Math.round(maxM * FEET_PER_METER),
      gainMeters: Math.round(gainM),
      gainFeet: Math.round(gainM * FEET_PER_METER),
    };
  });

  readonly riderSvgPos = computed(() => {
    const curr = this.currentMile();
    const { start, end } = this.activeWindow();
    if (curr < start || curr > end) return null;

    const pts = this.chartPoints();
    if (pts.length === 0) return null;

    let closest = pts[0];
    let minDiff = Math.abs(pts[0].mile - curr);
    for (const p of pts) {
      const diff = Math.abs(p.mile - curr);
      if (diff < minDiff) {
        minDiff = diff;
        closest = p;
      }
    }

    return {
      x: closest.x,
      y: closest.y,
      eleFeet: closest.eleFeet,
      eleMeters: closest.eleMeters,
    };
  });

  readonly visiblePasses = computed(() => {
    const { start, end } = this.activeWindow();
    const pts = this.chartPoints();
    if (pts.length === 0) return [];

    const drawWidth = this.svgWidth - this.padLeft - this.padRight;
    const windowMiles = Math.max(1, end - start);

    return this.dynamicPasses()
      .filter((pass) => pass.routeMile >= start && pass.routeMile <= end)
      .map((pass) => {
        const x = this.padLeft + ((pass.routeMile - start) / windowMiles) * drawWidth;
        let closest = pts[0];
        let minDiff = Infinity;
        for (const p of pts) {
          const diff = Math.abs(p.mile - pass.routeMile);
          if (diff < minDiff) {
            minDiff = diff;
            closest = p;
          }
        }
        return {
          ...pass,
          svgX: Math.round(x * 10) / 10,
          svgY: closest.y,
        };
      });
  });

  readonly climbsWithStatus = computed<UpcomingClimb[]>(() => {
    this.etaPhysics.cacheVersion();
    this.settings.paceMode();
    this.settings.riderPowerWatts();
    if (typeof (this.settings as { effectivePowerWatts?: () => number }).effectivePowerWatts === 'function') {
      (this.settings as { effectivePowerWatts: () => number }).effectivePowerWatts();
    }
    this.settings.avgSpeedMph();
    this.empirical?.revision();
    this.climbTracker?.activeElapsedSeconds();
    this.climbTracker?.resultsByRoute();

    const curr = this.currentMile();
    const currKm = curr * KM_PER_MILE;
    const riderEleM = this.currentRiderEle().meters;
    const trackPts = this.routeService.trackPoints();
    const activeRouteId =
      typeof this.routeService.activeRouteId === 'function' ? this.routeService.activeRouteId() : null;
    const nowMs =
      this.gpsSimulator?.running() &&
      typeof this.gpsSimulator.simulatedClockMs === 'function' &&
      this.gpsSimulator.simulatedClockMs() > 0
        ? this.gpsSimulator.simulatedClockMs()
        : Date.now();

    let liveSpeedKph: number | null = null;
    if (this.gpsSimulator?.running()) {
      liveSpeedKph = this.gpsSimulator.simulatedSpeedKph();
    } else if (this.geolocation?.gpsState()?.enabled) {
      liveSpeedKph = this.geolocation.gpsState().speedKph ?? null;
    }
    const predictedHereKmh =
      liveSpeedKph !== null &&
      typeof this.etaPhysics.getPredictedSpeedAtMileKmh === 'function'
        ? this.etaPhysics.getPredictedSpeedAtMileKmh(curr, this.routeService.totalDistanceMiles)
        : null;

    return this.dynamicClimbs().map((climb) => {
      let status: 'passed' | 'climbing' | 'upcoming';
      let distanceToStartMiles = 0;
      let distanceToStartKm = 0;
      let distanceToSummitMiles = 0;
      let distanceToSummitKm = 0;
      let distanceAgoMiles = 0;
      let distanceAgoKm = 0;
      let climbRemainingMeters = 0;
      let climbCompletedPercent = 0;

      if (curr < climb.startMile) {
        status = 'upcoming';
        distanceToStartMiles = Math.round((climb.startMile - curr) * 10) / 10;
        distanceToStartKm = Math.round((climb.startKm - currKm) * 10) / 10;
        distanceToSummitMiles = Math.round((climb.endMile - curr) * 10) / 10;
        distanceToSummitKm = Math.round((climb.endKm - currKm) * 10) / 10;
        climbRemainingMeters = climb.elevationGainMeters;
      } else if (curr <= climb.endMile) {
        status = 'climbing';
        distanceToSummitMiles = Math.round((climb.endMile - curr) * 10) / 10;
        distanceToSummitKm = Math.round((climb.endKm - currKm) * 10) / 10;
        climbRemainingMeters = Math.max(0, climb.summitElevationMeters - riderEleM);
        const climbSpan = Math.max(0.1, climb.lengthMiles);
        climbCompletedPercent = Math.min(
          100,
          Math.max(0, Math.round(((curr - climb.startMile) / climbSpan) * 100)),
        );
      } else {
        status = 'passed';
        distanceAgoMiles = Math.round((curr - climb.endMile) * 10) / 10;
        distanceAgoKm = Math.round((currKm - climb.endKm) * 10) / 10;
        climbCompletedPercent = 100;
      }

      const climbRemainingFeet = Math.round(climbRemainingMeters * FEET_PER_METER);
      const stats =
        status === 'climbing'
          ? this.etaPhysics.getClimbPhysicsStats(curr, climb.endMile)
          : this.etaPhysics.getClimbPhysicsStats(climb.startMile, climb.endMile);

      const fullStats =
        status === 'climbing'
          ? this.etaPhysics.getClimbPhysicsStats(climb.startMile, climb.endMile)
          : stats;
      const baseElapsedSpanSec =
        status === 'climbing' ? Math.max(0, fullStats.estimatedSeconds - stats.estimatedSeconds) : 0;
      const baseElapsedHikeBikeSec =
        status === 'climbing' ? Math.max(0, fullStats.hikeBikeSeconds - stats.hikeBikeSeconds) : 0;

      const challenge =
        status !== 'passed' && this.climbTracker
          ? this.climbTracker.buildChallengeForClimb({
              climb,
              currentMile: curr,
              baseRemainingSeconds: stats.estimatedSeconds,
              baseElapsedSpanSeconds: baseElapsedSpanSec,
              baseRemainingHikeBikeSeconds: stats.hikeBikeSeconds,
              baseElapsedHikeBikeSeconds: baseElapsedHikeBikeSec,
              liveSpeedKph: status === 'climbing' ? liveSpeedKph : null,
              predictedSpeedAtLocationKmh: status === 'climbing' ? predictedHereKmh : null,
            })
          : null;

      const effectiveRemainingSeconds = challenge ? challenge.estimatedRemainingSeconds : stats.estimatedSeconds;
      const savedPerformance = this.climbTracker?.getSavedPerformance(activeRouteId, climb.id) ?? null;

      let summitClockTimeFormatted: string | undefined;
      if (status !== 'passed') {
        const etaToSummitSec =
          status === 'climbing' && challenge
            ? challenge.estimatedRemainingSeconds
            : typeof this.etaPhysics.calculateEtaSeconds === 'function'
              ? this.etaPhysics.calculateEtaSeconds(curr, climb.endMile)
              : effectiveRemainingSeconds;
        summitClockTimeFormatted = new Date(nowMs + Math.max(0, etaToSummitSec) * 1000).toLocaleTimeString(
          [],
          { hour: 'numeric', minute: '2-digit' },
        );
      }

      const climbWeather =
        typeof this.weatherService.getClimbForecast === 'function'
          ? this.weatherService.getClimbForecast(climb.id)
          : null;
      const miniProfile = this.buildMiniProfile(
        climb,
        trackPts,
        curr,
        status === 'climbing',
        climbWeather,
      );

      return {
        ...climb,
        status,
        distanceToStartMiles,
        distanceToStartKm,
        distanceToSummitMiles,
        distanceToSummitKm,
        distanceAgoMiles,
        distanceAgoKm,
        climbRemainingMeters,
        climbRemainingFeet,
        climbCompletedPercent,
        estimatedSeconds: effectiveRemainingSeconds,
        estimatedTimeFormatted: this.formatDuration(effectiveRemainingSeconds),
        hikeBikeDistanceKm: stats.hikeBikeDistanceKm,
        hikeBikeDistanceMiles: stats.hikeBikeDistanceMiles,
        hikeBikeDistanceMeters: stats.hikeBikeDistanceMeters,
        hikeBikeSeconds: stats.hikeBikeSeconds,
        hikeBikeTimeFormatted: this.formatDuration(stats.hikeBikeSeconds),
        climbWeather,
        miniProfile,
        summitClockTimeFormatted,
        challenge,
        savedPerformance,
      };
    });
  });

  readonly filteredClimbs = computed<UpcomingClimb[]>(() => {
    const filter = this.climbFilter();
    const climbs = this.climbsWithStatus();

    if (filter === 'all') {
      return climbs;
    }
    if (filter === 'window') {
      const { start, end } = this.activeWindow();
      return climbs.filter((c) => c.startMile <= end && c.endMile >= start);
    }
    return climbs.filter((c) => c.status !== 'passed');
  });

  readonly windowClimbsCount = computed(() => {
    const { start, end } = this.activeWindow();
    return this.dynamicClimbs().filter((c) => c.startMile <= end && c.endMile >= start).length;
  });

  readonly upcomingClimbsCount = computed(() => {
    return this.climbsWithStatus().filter((c) => c.status !== 'passed').length;
  });

  formatDuration(seconds: number): string {
    if (seconds <= 0) return '0m';
    const totalMinutes = Math.round(seconds / 60);
    if (totalMinutes === 0) return '<1m';
    return formatDurationSeconds(seconds);
  }

  toggleClimbWeatherBreakdown(climbId: string): void {
    this.expandedClimbWeatherId.update((curr) => (curr === climbId ? null : climbId));
  }

  isClimbWeatherExpanded(climbId: string): boolean {
    return this.expandedClimbWeatherId() === climbId;
  }

  setClimbFilter(filter: ClimbFilterMode): void {
    this.climbFilter.set(filter);
  }

  setZoom(mode: ProfileWindowMode): void {
    this.customWindow.set(null);
    this.zoomMode.set(mode);
    this.clearScrub(true);
  }

  zoomToClimb(climb: Climb): void {
    const padMiles = Math.max(0.25, (climb.endMile - climb.startMile) * 0.12);
    const totalMiles = this.routeService.totalDistanceMiles || climb.endMile + padMiles;
    this.customWindow.set({
      start: Math.max(0, Math.round((climb.startMile - padMiles) * 10) / 10),
      end: Math.min(totalMiles, Math.round((climb.endMile + padMiles) * 10) / 10),
      label: climb.name,
    });
    this.clearScrub(true);
  }

  clearCustomWindow(): void {
    this.customWindow.set(null);
    this.clearScrub(true);
  }

  exportClimbZwift(climb: Climb, mode: 'erg' | 'freeride' = 'erg'): string {
    const trackPts = this.routeService.trackPoints();
    const intervals =
      typeof this.etaPhysics.surfaceIntervals === 'function'
        ? this.etaPhysics.surfaceIntervals()
        : [];
    const routeName =
      typeof this.routeService.activeRouteId === 'function'
        ? this.routeService.activeRouteId() || 'Bikepack'
        : 'Bikepack';
    const totalMassKg =
      typeof this.settings.totalSystemMassKg === 'function'
        ? this.settings.totalSystemMassKg()
        : 89;

    const ftpWatts =
      typeof (this.settings as { effectivePowerWatts?: () => number }).effectivePowerWatts === 'function'
        ? (this.settings as { effectivePowerWatts: () => number }).effectivePowerWatts()
        : this.settings.riderPowerWatts();

    const xml = generateClimbZwoXml(climb, trackPts, intervals, {
      ftpWatts: ftpWatts || 200,
      totalMassKg,
      routeName,
      mode,
    });

    const slug = climb.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'climb';
    const filename = `${slug}-${mode}.zwo`;

    const ok = this.fileIo?.downloadTextFile(filename, xml, 'application/xml') ?? false;
    if (ok) {
      this.toast?.showSuccess(`Exported ${filename}`);
    }
    return xml;
  }

  buildMiniProfile(
    climb: Climb,
    trackPts: [number, number, number, number, number][],
    currentMile: number,
    isClimbing: boolean,
    climbWeather?: ClimbWeatherForecast | null,
  ): ClimbMiniProfile {
    return buildClimbMiniProfile(climb, trackPts, currentMile, isClimbing, climbWeather);
  }

  /**
   * Handles normalized scrub ratio in [0, 1] safely (ignores NaN / non-finite ratios).
   */
  handleScrubRatio(ratio: number, isPinnedAction = false): void {
    if (!Number.isFinite(ratio)) return;
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    const svgTargetX = this.svgWidth * clampedRatio;

    this.popupSide.set(clampedRatio > 0.5 ? 'left' : 'right');

    const pts = this.chartPoints();
    if (pts.length === 0) return;

    let closest = pts[0];
    let minDiff = Infinity;
    for (const p of pts) {
      const diff = Math.abs(p.x - svgTargetX);
      if (diff < minDiff) {
        minDiff = diff;
        closest = p;
      }
    }

    const curr = this.currentMile();
    this.scrubX.set(closest.x);
    this.scrubY.set(closest.y);
    this.scrubData.set({
      routeMile: closest.mile,
      routeKm: closest.km,
      elevationMeters: closest.eleMeters,
      elevationFeet: closest.eleFeet,
      gradePercent: closest.gradePercent,
      distanceAheadMiles: Math.round((closest.mile - curr) * 10) / 10,
      distanceAheadKm: Math.round((closest.km - curr * KM_PER_MILE) * 10) / 10,
    });

    if (isPinnedAction) {
      this.isPinned.set(true);
    }
  }

  clearScrub(force = false): void {
    if (!force && this.isPinned()) {
      return;
    }
    this.scrubData.set(null);
    this.scrubX.set(null);
    this.scrubY.set(null);
    this.isPinned.set(false);
  }
}
