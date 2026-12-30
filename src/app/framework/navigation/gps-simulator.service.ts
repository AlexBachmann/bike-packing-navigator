import {
  ApplicationRef,
  Injectable,
  OnDestroy,
  Signal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { AnyTrackPointTuple, calculateBearing, normalizeBearing } from '../../data/math/geo-math';
import { KM_PER_MILE } from '../../data/math/units';
import {
  SIM_MAX_TIME_SCALE,
  SIM_MIN_TIME_SCALE,
  SIM_TIME_SCALE_STEPS,
  SimulatorMode,
  SimulatorState
} from '../../data/models/ride-cockpit.model';
import { CyclingPhysicsEngine } from '../physics/cycling-physics.engine';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { RouteDataService } from '../route/route-data.service';
import { DeadReckoningService } from './dead-reckoning.service';
import { RiderTelemetryService } from './rider-telemetry.service';

export {
  SIM_MAX_TIME_SCALE,
  SIM_MIN_TIME_SCALE,
  SIM_TIME_SCALE_STEPS
} from '../../data/models/ride-cockpit.model';
export type { SimulatorMode, SimulatorState } from '../../data/models/ride-cockpit.model';

export interface SimulatedStepEvent {
  mile: number;
  coords: [number, number] | null;
  heading: number;
  speedKph: number;
  clockMs: number;
}

const DEFAULT_SPEED_KPH = 15;
const DEFAULT_POWER_WATTS = 100;
const DEFAULT_TIME_SCALE = 1;
const DEFAULT_TICK_INTERVAL_MS = 500;
const MAX_TIMER_REAL_DELTA_SEC = 2.0;
const MAX_SUBSTEP_SIM_SEC = 15.0;
const MAX_SUBSTEP_MILES = 0.031; // ~50 m, matching physics STEP_METERS
const MAX_SUBSTEPS_PER_TICK = 4000;

@Injectable({
  providedIn: 'root',
})
export class GpsSimulatorService implements OnDestroy {
  private readonly routeDataService = inject(RouteDataService, { optional: true });
  private readonly deadReckoning = inject(DeadReckoningService, { optional: true });
  private readonly etaPhysics = inject(EtaPhysicsService, { optional: true });
  private readonly cyclingPhysics = inject(CyclingPhysicsEngine, { optional: true });
  private readonly riderTelemetry = inject(RiderTelemetryService, { optional: true });
  private readonly appRef = inject(ApplicationRef, { optional: true });

  private points: readonly AnyTrackPointTuple[] = [];
  private lastIndex = 0;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private lastTimestamp = 0;
  private readonly stepListeners = new Set<(step: SimulatedStepEvent) => void>();

  private readonly _state = signal<SimulatorState>({
    running: false,
    mode: 'power',
    speedKph: DEFAULT_SPEED_KPH,
    powerWatts: DEFAULT_POWER_WATTS,
    timeScale: DEFAULT_TIME_SCALE,
    simulatedMile: 0,
    simulatedCoords: null,
    simulatedHeading: 0,
    simulatedSpeedKph: 0,
    simulatedClockMs: 0,
    elapsedSimSeconds: 0,
  });

  readonly state: Signal<SimulatorState> = this._state.asReadonly();
  readonly running = computed(() => this._state().running);
  readonly mode = computed(() => this._state().mode);
  readonly speedKph = computed(() => this._state().speedKph);
  readonly powerWatts = computed(() => this._state().powerWatts);
  readonly timeScale = computed(() => this._state().timeScale);
  readonly simulatedMile = computed(() => this._state().simulatedMile);
  readonly simulatedCoords = computed(() => this._state().simulatedCoords);
  readonly simulatedHeading = computed(() => this._state().simulatedHeading);
  readonly simulatedSpeedKph = computed(() => this._state().simulatedSpeedKph);
  readonly simulatedClockMs = computed(() => this._state().simulatedClockMs);
  readonly elapsedSimSeconds = computed(() => this._state().elapsedSimSeconds);

  /** Live/preview rider speed (km/h) at the current simulated position for the active mode. */
  readonly previewSpeedKph = computed<number>(() => {
    const s = this._state();
    if (s.running) {
      return s.simulatedSpeedKph;
    }
    this.etaPhysics?.cacheVersion();
    if (this.points.length < 2) {
      return s.mode === 'speed' ? s.speedKph : 0;
    }
    return this.resolveInstantSpeedKph(
      s.simulatedMile,
      s.mode,
      s.speedKph,
      s.powerWatts,
      this.getCanonicalTotalMiles(),
    );
  });

  ngOnDestroy(): void {
    this.stop();
    this.stepListeners.clear();
  }

  onSimulatedStep(listener: (step: SimulatedStepEvent) => void): () => void {
    this.stepListeners.add(listener);
    return () => {
      this.stepListeners.delete(listener);
    };
  }

  setTrackPoints(trackPoints: readonly AnyTrackPointTuple[]): void {
    this.points = trackPoints || [];
    this.lastIndex = 0;
    if (this.points.length > 0 && !this._state().running) {
      const currentSimMile = this._state().simulatedMile;
      const canonicalTotal =
        this.getCanonicalTotalMiles() || this.getPointMile(this.points.length - 1);
      const clampedMile = Math.max(
        this.getPointMile(0),
        Math.min(canonicalTotal, currentSimMile),
      );
      const position = this.interpolate(clampedMile);
      this._state.update((s) => ({
        ...s,
        simulatedMile: clampedMile,
        simulatedCoords: position.coords,
        simulatedHeading: position.heading,
      }));
    }
  }

  setMode(mode: SimulatorMode): void {
    const cleanMode: SimulatorMode = mode === 'power' ? 'power' : 'speed';
    const cur = this._state();
    if (cur.mode === cleanMode) return;

    const nextLiveSpeed = cur.running
      ? this.resolveInstantSpeedKph(
          cur.simulatedMile,
          cleanMode,
          cur.speedKph,
          cur.powerWatts,
          this.getCanonicalTotalMiles(),
        )
      : 0;

    this._state.update((s) => ({
      ...s,
      mode: cleanMode,
      simulatedSpeedKph: s.running ? nextLiveSpeed : 0,
    }));

    if (cur.running) {
      this.syncDeadReckoningVelocity(nextLiveSpeed, cur.timeScale);
    }
  }

  setPower(watts: number): void {
    const validPower = Number.isFinite(watts) ? Math.max(0, Math.min(1500, Math.round(watts))) : 0;
    const cur = this._state();
    const isRunningPower = cur.running && cur.mode === 'power';
    const nextLiveSpeed = isRunningPower
      ? this.resolveInstantSpeedKph(
          cur.simulatedMile,
          'power',
          cur.speedKph,
          validPower,
          this.getCanonicalTotalMiles(),
        )
      : cur.simulatedSpeedKph;

    this._state.update((s) => ({
      ...s,
      powerWatts: validPower,
      simulatedSpeedKph: s.running ? nextLiveSpeed : 0,
    }));

    if (isRunningPower) {
      this.syncDeadReckoningVelocity(nextLiveSpeed, cur.timeScale);
    }
  }

  setTimeScale(scale: number): void {
    const clamped = Number.isFinite(scale)
      ? Math.max(SIM_MIN_TIME_SCALE, Math.min(SIM_MAX_TIME_SCALE, Math.round(scale)))
      : SIM_MIN_TIME_SCALE;
    const cur = this._state();
    if (cur.timeScale === clamped) return;

    this._state.update((s) => ({
      ...s,
      timeScale: clamped,
    }));

    if (cur.running) {
      this.syncDeadReckoningVelocity(cur.simulatedSpeedKph, clamped);
    }
  }

  doubleTimeScale(): void {
    this.setTimeScale(this._state().timeScale * 2);
  }

  halveTimeScale(): void {
    this.setTimeScale(Math.max(SIM_MIN_TIME_SCALE, Math.round(this._state().timeScale / 2)));
  }

  start(
    speedKph?: number,
    trackPoints?: readonly AnyTrackPointTuple[],
    tickIntervalMs: number = DEFAULT_TICK_INTERVAL_MS,
  ): void {
    if (trackPoints && trackPoints.length > 0) {
      this.setTrackPoints(trackPoints);
    } else if (this.points.length === 0 && this.routeDataService) {
      const guidance =
        typeof this.routeDataService.guidanceTrackPoints === 'function'
          ? this.routeDataService.guidanceTrackPoints()
          : [];
      const rPoints =
        guidance && guidance.length >= 2 ? guidance : this.routeDataService.trackPoints();
      if (rPoints && rPoints.length > 0) {
        this.setTrackPoints(rPoints);
      }
    }

    if (this.points.length < 2) {
      return;
    }

    const cur = this._state();
    const hasExplicitSpeed = typeof speedKph === 'number' && Number.isFinite(speedKph);
    const activeMode: SimulatorMode = hasExplicitSpeed ? 'speed' : cur.mode;
    const activeSpeedPreset = hasExplicitSpeed ? speedKph : cur.speedKph;
    const canonicalTotal =
      this.getCanonicalTotalMiles() || this.getPointMile(this.points.length - 1);
    const minMile = this.getPointMile(0);

    let startMile = cur.simulatedMile;
    if (activeMode === 'speed') {
      if (activeSpeedPreset >= 0 && startMile >= canonicalTotal) {
        startMile = minMile;
        this.lastIndex = 0;
      } else if (activeSpeedPreset < 0 && startMile <= minMile) {
        startMile = minMile;
        this.lastIndex = 0;
      }
    } else if (startMile >= canonicalTotal) {
      startMile = minMile;
      this.lastIndex = 0;
    }

    this.clearTimer();

    const position = this.interpolate(startMile);
    const initialInstantSpeed = this.resolveInstantSpeedKph(
      startMile,
      activeMode,
      activeSpeedPreset,
      cur.powerWatts,
      canonicalTotal,
    );
    const motionHeading =
      initialInstantSpeed < 0 ? normalizeBearing(position.heading + 180) : position.heading;
    const startClockMs = cur.simulatedClockMs > 0 ? cur.simulatedClockMs : Date.now();

    this._state.set({
      running: true,
      mode: activeMode,
      speedKph: activeSpeedPreset,
      powerWatts: cur.powerWatts,
      timeScale: cur.timeScale,
      simulatedMile: startMile,
      simulatedCoords: position.coords,
      simulatedHeading: motionHeading,
      simulatedSpeedKph: initialInstantSpeed,
      simulatedClockMs: startClockMs,
      elapsedSimSeconds: cur.elapsedSimSeconds,
    });

    if (position.coords) {
      this.recordSimSample(startMile, position.coords, motionHeading, initialInstantSpeed, startClockMs);
    }

    if (this.deadReckoning && position.coords) {
      if (typeof this.deadReckoning.reset === 'function') {
        this.deadReckoning.reset(startMile, position.coords, motionHeading);
      }
      this.deadReckoning.updateGpsFix(
        {
          latitude: position.coords[0],
          longitude: position.coords[1],
          timestamp: startClockMs,
          projectedMile: startMile,
          heading: motionHeading,
        },
        initialInstantSpeed,
        cur.timeScale,
      );
    }

    this.lastTimestamp = Date.now();
    this.intervalId = setInterval(() => {
      const now = Date.now();
      const deltaSec = Math.min(MAX_TIMER_REAL_DELTA_SEC, Math.max(0, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;
      this.tick(deltaSec);
    }, tickIntervalMs);
  }

  stop(): void {
    this.clearTimer();
    const current = this._state();
    this._state.update((s) => ({
      ...s,
      running: false,
      simulatedSpeedKph: 0,
    }));
    if (this.deadReckoning) {
      if (typeof this.deadReckoning.reset === 'function') {
        this.deadReckoning.reset(
          current.simulatedMile,
          current.simulatedCoords,
          current.simulatedHeading,
        );
      } else {
        this.deadReckoning.stop();
      }
    }
    this.notifyApp();
  }

  /**
   * Updates fixed-speed preset in km/h (preserves negative speed for reverse simulation).
   * Immediately updates DeadReckoningService when running in Speed mode.
   */
  setSpeed(speedKph: number): void {
    const validSpeed = Number.isFinite(speedKph) ? speedKph : 0;
    const cur = this._state();
    const isRunningSpeed = cur.running && cur.mode === 'speed';

    this._state.update((s) => ({
      ...s,
      speedKph: validSpeed,
      simulatedSpeedKph: isRunningSpeed ? validSpeed : s.simulatedSpeedKph,
    }));

    if (isRunningSpeed) {
      this.syncDeadReckoningVelocity(validSpeed, cur.timeScale);
    }
  }

  seek(mile: number): void {
    if (this.points.length === 0 && this.routeDataService) {
      const guidance =
        typeof this.routeDataService.guidanceTrackPoints === 'function'
          ? this.routeDataService.guidanceTrackPoints()
          : [];
      const rPoints =
        guidance && guidance.length >= 2 ? guidance : this.routeDataService.trackPoints();
      if (rPoints && rPoints.length > 0) {
        this.points = rPoints;
        this.lastIndex = 0;
      }
    }

    if (this.points.length === 0) {
      this._state.update((s) => ({ ...s, simulatedMile: Math.max(0, mile) }));
      return;
    }

    const canonicalTotal =
      this.getCanonicalTotalMiles() || this.getPointMile(this.points.length - 1);
    const clampedMile = Math.max(this.getPointMile(0), Math.min(canonicalTotal, mile));
    const position = this.interpolate(clampedMile);
    const cur = this._state();

    if (clampedMile >= canonicalTotal) {
      this.clearTimer();
      this._state.set({
        ...cur,
        running: false,
        simulatedMile: canonicalTotal,
        simulatedCoords: position.coords,
        simulatedHeading: position.heading,
        simulatedSpeedKph: 0,
      });
      if (this.deadReckoning) {
        if (typeof this.deadReckoning.reset === 'function') {
          this.deadReckoning.reset(canonicalTotal, position.coords, position.heading);
        } else {
          this.deadReckoning.stop();
        }
      }
      this.notifyApp();
      return;
    }

    const nextLiveSpeed = cur.running
      ? this.resolveInstantSpeedKph(
          clampedMile,
          cur.mode,
          cur.speedKph,
          cur.powerWatts,
          canonicalTotal,
        )
      : 0;

    this._state.update((s) => ({
      ...s,
      simulatedMile: clampedMile,
      simulatedCoords: position.coords,
      simulatedHeading: position.heading,
      simulatedSpeedKph: s.running ? nextLiveSpeed : 0,
    }));

    if (this.deadReckoning && position.coords) {
      if (cur.running) {
        this.deadReckoning.updateGpsFix(
          {
            latitude: position.coords[0],
            longitude: position.coords[1],
            timestamp: cur.simulatedClockMs > 0 ? cur.simulatedClockMs : Date.now(),
            projectedMile: clampedMile,
            heading: position.heading,
          },
          nextLiveSpeed,
          cur.timeScale,
        );
      } else if (typeof this.deadReckoning.reset === 'function') {
        this.deadReckoning.reset(clampedMile, position.coords, position.heading);
      } else {
        this.deadReckoning.stop();
      }
    }
  }

  tick(deltaSeconds: number = 1.0): void {
    const cur = this._state();
    if (!cur.running || this.points.length < 2) {
      return;
    }

    const canonicalTotal =
      this.getCanonicalTotalMiles() || this.getPointMile(this.points.length - 1);
    const minMile = this.getPointMile(0);
    const timeScale = Math.max(SIM_MIN_TIME_SCALE, cur.timeScale);
    let remainingSimSec = Math.max(0, deltaSeconds) * timeScale;

    let simMile = cur.simulatedMile;
    let simClockMs = cur.simulatedClockMs > 0 ? cur.simulatedClockMs : Date.now();
    let elapsedSimSec = cur.elapsedSimSeconds;
    let lastSpeed = this.resolveInstantSpeedKph(
      simMile,
      cur.mode,
      cur.speedKph,
      cur.powerWatts,
      canonicalTotal,
    );
    let hitEnd = false;
    let hitStart = false;
    let subSteps = 0;

    while (remainingSimSec > 1e-6 && subSteps < MAX_SUBSTEPS_PER_TICK) {
      subSteps++;
      const vStart = this.resolveInstantSpeedKph(
        simMile,
        cur.mode,
        cur.speedKph,
        cur.powerWatts,
        canonicalTotal,
      );

      let subSec = Math.min(remainingSimSec, MAX_SUBSTEP_SIM_SEC);
      const absStart = Math.abs(vStart);
      if (absStart > 0.01) {
        const maxSecForDist = (MAX_SUBSTEP_MILES * KM_PER_MILE * 3600) / absStart;
        if (subSec > maxSecForDist) {
          subSec = maxSecForDist;
        }
      }
      if (subSec <= 1e-9) {
        break;
      }

      if (cur.mode === 'power' && absStart > 0.1) {
        const halfMile = Math.max(
          minMile,
          Math.min(canonicalTotal, simMile + 0.5 * (vStart * subSec) / (3600 * KM_PER_MILE)),
        );
        const vMid = this.resolveInstantSpeedKph(
          halfMile,
          cur.mode,
          cur.speedKph,
          cur.powerWatts,
          canonicalTotal,
        );
        lastSpeed = vMid;
        const absMid = Math.abs(vMid);
        if (absMid > absStart && absMid > 0.01) {
          const maxSecForMid = (MAX_SUBSTEP_MILES * KM_PER_MILE * 3600) / absMid;
          if (subSec > maxSecForMid) {
            subSec = maxSecForMid;
          }
        }
      } else {
        lastSpeed = vStart;
      }

      const deltaMiles = (lastSpeed * subSec) / (3600 * KM_PER_MILE);
      const candidateMile = simMile + deltaMiles;

      if (lastSpeed >= 0 && candidateMile >= canonicalTotal) {
        const frac = deltaMiles > 1e-9 ? Math.max(0, Math.min(1, (canonicalTotal - simMile) / deltaMiles)) : 1;
        const usedSec = subSec * frac;
        simMile = canonicalTotal;
        simClockMs += usedSec * 1000;
        elapsedSimSec += usedSec;
        hitEnd = true;
        break;
      }

      if (lastSpeed < 0 && candidateMile <= minMile) {
        const frac = Math.abs(deltaMiles) > 1e-9 ? Math.max(0, Math.min(1, (simMile - minMile) / Math.abs(deltaMiles))) : 1;
        const usedSec = subSec * frac;
        simMile = minMile;
        simClockMs += usedSec * 1000;
        elapsedSimSec += usedSec;
        hitStart = true;
        break;
      }

      simMile = candidateMile;
      simClockMs += subSec * 1000;
      elapsedSimSec += subSec;
      remainingSimSec -= subSec;

      const subPos = this.interpolate(simMile);
      const subHeading = lastSpeed < 0 ? normalizeBearing(subPos.heading + 180) : subPos.heading;
      this.recordSimSample(simMile, subPos.coords, subHeading, lastSpeed, simClockMs);
      this.emitStep({
        mile: simMile,
        coords: subPos.coords,
        heading: subHeading,
        speedKph: lastSpeed,
        clockMs: simClockMs,
      });
    }

    if (hitEnd) {
      this.clearTimer();
      const lastPoint = this.points[this.points.length - 1];
      const prevPoint = this.points[this.points.length - 2];
      const finalHeading = calculateBearing(prevPoint[0], prevPoint[1], lastPoint[0], lastPoint[1]);
      const finalCoords: [number, number] = [lastPoint[0], lastPoint[1]];

      this.recordSimSample(canonicalTotal, finalCoords, finalHeading, lastSpeed, simClockMs);
      this.emitStep({
        mile: canonicalTotal,
        coords: finalCoords,
        heading: finalHeading,
        speedKph: 0,
        clockMs: simClockMs,
      });

      this._state.set({
        ...cur,
        running: false,
        simulatedMile: canonicalTotal,
        simulatedCoords: finalCoords,
        simulatedHeading: finalHeading,
        simulatedSpeedKph: 0,
        simulatedClockMs: simClockMs,
        elapsedSimSeconds: elapsedSimSec,
      });
      if (this.deadReckoning) {
        if (typeof this.deadReckoning.reset === 'function') {
          this.deadReckoning.reset(canonicalTotal, finalCoords, finalHeading);
        } else {
          this.deadReckoning.stop();
        }
      }
      this.notifyApp();
      return;
    }

    if (hitStart) {
      this.clearTimer();
      const firstPoint = this.points[0];
      const nextPoint = this.points[1];
      const startHeading = calculateBearing(
        firstPoint[0],
        firstPoint[1],
        nextPoint[0],
        nextPoint[1],
      );
      const startCoords: [number, number] = [firstPoint[0], firstPoint[1]];

      this.emitStep({
        mile: minMile,
        coords: startCoords,
        heading: startHeading,
        speedKph: 0,
        clockMs: simClockMs,
      });

      this._state.set({
        ...cur,
        running: false,
        simulatedMile: minMile,
        simulatedCoords: startCoords,
        simulatedHeading: startHeading,
        simulatedSpeedKph: 0,
        simulatedClockMs: simClockMs,
        elapsedSimSeconds: elapsedSimSec,
      });
      if (this.deadReckoning) {
        if (typeof this.deadReckoning.reset === 'function') {
          this.deadReckoning.reset(minMile, startCoords, startHeading);
        } else {
          this.deadReckoning.stop();
        }
      }
      this.notifyApp();
      return;
    }

    const position = this.interpolate(simMile);
    const motionHeading = lastSpeed < 0 ? normalizeBearing(position.heading + 180) : position.heading;

    this._state.set({
      ...cur,
      running: true,
      simulatedMile: simMile,
      simulatedCoords: position.coords,
      simulatedHeading: motionHeading,
      simulatedSpeedKph: lastSpeed,
      simulatedClockMs: simClockMs,
      elapsedSimSeconds: elapsedSimSec,
    });

    if (this.deadReckoning && position.coords) {
      this.deadReckoning.updateGpsFix(
        {
          latitude: position.coords[0],
          longitude: position.coords[1],
          timestamp: simClockMs,
          projectedMile: simMile,
          heading: motionHeading,
        },
        lastSpeed,
        timeScale,
      );
    }
    this.notifyApp();
  }

  reset(): void {
    this.stop();
    this.lastIndex = 0;
    const startMile = this.points.length > 0 ? this.getPointMile(0) : 0;
    const position =
      this.points.length > 0 ? this.interpolate(startMile) : { coords: null, heading: 0 };

    if (typeof this.riderTelemetry?.clearSimulated === 'function') {
      this.riderTelemetry.clearSimulated();
    }

    this._state.update((s) => ({
      ...s,
      running: false,
      simulatedMile: startMile,
      simulatedCoords: position.coords,
      simulatedHeading: position.heading,
      simulatedSpeedKph: 0,
      simulatedClockMs: 0,
      elapsedSimSeconds: 0,
    }));
    if (this.deadReckoning) {
      if (typeof this.deadReckoning.reset === 'function') {
        this.deadReckoning.reset(startMile, position.coords, position.heading);
      } else {
        this.deadReckoning.stop();
      }
    }
  }

  private resolveInstantSpeedKph(
    mile: number,
    mode: SimulatorMode,
    speedKph: number,
    powerWatts: number,
    canonicalTotal?: number,
  ): number {
    if (mode === 'speed') {
      return speedKph;
    }

    if (
      this.etaPhysics &&
      typeof this.etaPhysics.getPredictedSpeedAtMileWithPowerKmh === 'function' &&
      typeof this.etaPhysics.trackPoints === 'function' &&
      this.etaPhysics.trackPoints().length >= 2
    ) {
      return this.etaPhysics.getPredictedSpeedAtMileWithPowerKmh(mile, powerWatts, canonicalTotal);
    }

    const grade = this.estimateLocalGrade(mile);
    if (this.cyclingPhysics && typeof this.cyclingPhysics.solveRidingSpeed === 'function') {
      return this.cyclingPhysics.solveRidingSpeed(powerWatts, grade, 0.012, 85);
    }

    const theta = Math.atan(grade);
    const forceN = 85 * 9.81 * (Math.sin(theta) + 0.012 * Math.cos(theta));
    if (forceN <= 0.5) {
      return 35;
    }
    const vMs = Math.max(0.5, (Math.max(10, powerWatts) * 0.96) / forceN);
    return Math.round(Math.min(45, Math.max(2, vMs * 3.6)) * 10) / 10;
  }

  private estimateLocalGrade(mile: number): number {
    const pts = this.points;
    if (pts.length < 2) return 0;
    const last = pts.length - 1;
    const getM = (idx: number) => (pts[idx].length >= 7 ? pts[idx][6] : pts[idx][4]);
    let idx = 0;
    for (let i = 0; i < last; i++) {
      if (getM(i) <= mile) idx = i;
      else break;
    }
    const p1 = pts[idx];
    const p2 = pts[Math.min(last, idx + 1)];
    const dmMeters = Math.max(10, (getM(Math.min(last, idx + 1)) - getM(idx)) * KM_PER_MILE * 1000);
    return Math.max(-0.35, Math.min(0.35, (p2[2] - p1[2]) / dmMeters));
  }

  private syncDeadReckoningVelocity(speedKph: number, timeScale: number): void {
    if (!this.deadReckoning) return;
    if (typeof this.deadReckoning.updateSpeed === 'function') {
      if (timeScale > 1) {
        this.deadReckoning.updateSpeed(speedKph, timeScale);
      } else {
        this.deadReckoning.updateSpeed(speedKph);
      }
      return;
    }
    const current = this._state();
    if (current.simulatedCoords) {
      this.deadReckoning.updateGpsFix(
        {
          latitude: current.simulatedCoords[0],
          longitude: current.simulatedCoords[1],
          timestamp: current.simulatedClockMs > 0 ? current.simulatedClockMs : Date.now(),
          projectedMile: current.simulatedMile,
          heading: current.simulatedHeading,
        },
        speedKph,
        timeScale,
      );
    }
  }

  private recordSimSample(
    mile: number,
    coords: [number, number] | null,
    heading: number,
    speedKph: number,
    clockMs: number,
  ): void {
    if (!coords || typeof this.riderTelemetry?.recordSimulatedFix !== 'function') {
      return;
    }
    const routeId =
      typeof this.routeDataService?.activeRouteId === 'function'
        ? this.routeDataService.activeRouteId()
        : null;
    this.riderTelemetry.recordSimulatedFix({
      lat: coords[0],
      lon: coords[1],
      speedKph,
      headingDeg: heading,
      routeId,
      routeKm: mile * KM_PER_MILE,
      timestamp: clockMs,
    });
  }

  private emitStep(step: SimulatedStepEvent): void {
    for (const listener of this.stepListeners) {
      listener(step);
    }
  }

  private getPointMile(idx: number): number {
    const pt = this.points[idx];
    return pt.length >= 7 ? pt[6] : pt[4];
  }

  private getCanonicalTotalMiles(): number | undefined {
    const rawPoints =
      typeof this.routeDataService?.trackPoints === 'function'
        ? this.routeDataService.trackPoints()
        : (this.routeDataService as any)?.trackPoints;
    if (rawPoints && rawPoints.length > 0) {
      return rawPoints[rawPoints.length - 1][4];
    }
    const totalSignal = this.routeDataService?.totalMilesSignal;
    const total = typeof totalSignal === 'function' ? totalSignal() : totalSignal;
    return typeof total === 'number' && total > 0 ? total : undefined;
  }

  private toTrackMile(canonicalMile: number): number {
    const pts = this.points;
    if (!pts || pts.length < 2) return canonicalMile;
    const trackTotalMiles = pts[pts.length - 1][4];
    const canonicalTotalMiles = this.getCanonicalTotalMiles();
    if (
      typeof canonicalTotalMiles === 'number' &&
      canonicalTotalMiles > 0 &&
      trackTotalMiles > 0 &&
      Math.abs(trackTotalMiles - canonicalTotalMiles) > 0.1
    ) {
      return (canonicalMile / canonicalTotalMiles) * trackTotalMiles;
    }
    return canonicalMile;
  }

  private notifyApp(): void {
    try {
      if (this.appRef && !this.appRef.destroyed) {
        this.appRef.tick();
      }
    } catch {
      // Ignore if tick is already in progress or destroyed
    }
  }

  private clearTimer(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private interpolate(mile: number): { coords: [number, number]; heading: number } {
    const pts = this.points;
    if (pts.length < 2) {
      const single = pts.length === 1 ? ([pts[0][0], pts[0][1]] as [number, number]) : null;
      return { coords: single!, heading: 0 };
    }

    const is7D = pts[0].length >= 7;
    const effectiveMile = is7D ? mile : this.toTrackMile(mile);
    const getMile = (idx: number) => (is7D ? pts[idx][6] : pts[idx][4]);
    const last = pts.length - 1;

    if (effectiveMile <= getMile(0)) {
      return {
        coords: [pts[0][0], pts[0][1]],
        heading: calculateBearing(pts[0][0], pts[0][1], pts[1][0], pts[1][1]),
      };
    }
    if (effectiveMile >= getMile(last)) {
      return {
        coords: [pts[last][0], pts[last][1]],
        heading: calculateBearing(pts[last - 1][0], pts[last - 1][1], pts[last][0], pts[last][1]),
      };
    }

    let i = this.lastIndex;
    if (i < 0 || i >= last || getMile(i) > effectiveMile || getMile(i + 1) < effectiveMile) {
      let low = 0;
      let high = last - 1;
      i = 0;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (getMile(mid) <= effectiveMile) {
          i = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
    }
    this.lastIndex = i;

    const p1 = pts[i];
    const p2 = pts[i + 1];
    const span = getMile(i + 1) - getMile(i);
    const t = span <= 1e-9 ? 0 : Math.max(0, Math.min(1, (effectiveMile - getMile(i)) / span));

    const lat = p1[0] + t * (p2[0] - p1[0]);
    const lon = p1[1] + t * (p2[1] - p1[1]);

    let heading = calculateBearing(p1[0], p1[1], p2[0], p2[1]);
    if (p1[0] === p2[0] && p1[1] === p2[1] && i + 2 < pts.length) {
      heading = calculateBearing(p2[0], p2[1], pts[i + 2][0], pts[i + 2][1]);
    }

    return { coords: [lat, lon], heading };
  }
}
