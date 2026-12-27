import {
  Injectable,
  OnDestroy,
  Signal,
  WritableSignal,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { calculateBearing, haversineMeters } from '../../data/math/geo-math';
import { KM_PER_MILE } from '../../data/math/units';
import { GpsState, ProjectionResult } from '../../data/models/waypoint.model';
import { GeolocationAdapterService } from '../../system/sensors/geolocation-adapter.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { DeadReckoningService } from './dead-reckoning.service';
import { RideRecordingService } from './ride-recording.service';
import { RiderTelemetryService } from './rider-telemetry.service';

export const GPS_RIDE_FREQUENCY_SECONDS = 1;
export const GPS_BATTERY_SAVER_STOPPED_SECONDS = 8;
export const GPS_BATTERY_SAVER_MOVING_THRESHOLD_KPH = 3.0;
export const GPS_DEFAULT_FREQUENCY_SECONDS = 15;

@Injectable({
  providedIn: 'root',
})
export class GeolocationService implements OnDestroy {
  private readonly geoAdapter = inject(GeolocationAdapterService);
  private readonly routeService = inject(RouteDataService, { optional: true });
  private readonly deadReckoning = inject(DeadReckoningService, { optional: true });
  private readonly settings = inject(SettingsService, { optional: true });
  private readonly rideRecording = inject(RideRecordingService, { optional: true });
  private readonly riderTelemetry = inject(RiderTelemetryService, { optional: true });
  private readonly etaPhysics = inject(EtaPhysicsService, { optional: true });

  private gpsIntervalId: ReturnType<typeof setInterval> | null = null;
  private activeIntervalMs: number | null = null;
  private customFrequencySeconds: number | null = null;
  private readonly mileUpdateListeners = new Set<(mile: number) => void>();

  readonly gpsState: WritableSignal<GpsState> = signal<GpsState>({
    enabled: false,
    loading: false,
    lastUpdated: null,
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    error: null,
    projection: null,
    speedKph: null,
    heading: null,
  });

  readonly isTracking: Signal<boolean> = computed(() => this.gpsState().enabled);
  readonly isLoading: Signal<boolean> = computed(() => this.gpsState().loading);
  readonly currentError: Signal<string | null> = computed(() => this.gpsState().error);
  readonly currentProjection: Signal<ProjectionResult | null> = computed(
    () => this.gpsState().projection,
  );

  constructor() {
    effect(() => {
      this.settings?.activeTab();
      if (typeof this.settings?.batterySaverGps === 'function') {
        this.settings.batterySaverGps();
      }
      if (this.isTracking()) {
        this.ensureGpsInterval();
      }
    });
  }

  ngOnDestroy(): void {
    this.stopTracking();
    this.mileUpdateListeners.clear();
  }

  onLocationUpdate(callback: (mile: number) => void): () => void {
    this.mileUpdateListeners.add(callback);
    return () => {
      this.mileUpdateListeners.delete(callback);
    };
  }

  startTracking(frequencySeconds?: number): void {
    if (typeof frequencySeconds === 'number' && frequencySeconds > 0) {
      this.customFrequencySeconds = frequencySeconds;
    }
    this.gpsState.update((s) => ({ ...s, enabled: true, error: null }));
    this.requestLocation();
    this.ensureGpsInterval();
  }

  startGpsTracking(frequencySeconds?: number): void {
    this.startTracking(frequencySeconds);
  }

  stopTracking(): void {
    this.stopGpsInterval();
    this.deadReckoning?.stop();
    this.customFrequencySeconds = null;
    this.gpsState.set({
      enabled: false,
      loading: false,
      lastUpdated: null,
      latitude: null,
      longitude: null,
      previousLatitude: null,
      previousLongitude: null,
      accuracyMeters: null,
      error: null,
      projection: null,
      speedKph: null,
      heading: null,
    });
  }

  stopGpsTracking(): void {
    this.stopTracking();
  }

  toggleTracking(): void {
    if (this.gpsState().enabled) {
      this.stopTracking();
    } else {
      this.startTracking();
    }
  }

  toggleGps(): void {
    this.toggleTracking();
  }

  retryGps(): void {
    this.startTracking();
  }

  setFrequency(seconds: number): void {
    this.customFrequencySeconds = Math.max(1, seconds);
    if (this.gpsState().enabled) {
      this.ensureGpsInterval();
    }
  }

  getFrequencySeconds(): number {
    if (this.customFrequencySeconds !== null) {
      return this.customFrequencySeconds;
    }
    const isRide = this.settings?.activeTab() === 'ride';
    if (!isRide) {
      return GPS_DEFAULT_FREQUENCY_SECONDS;
    }
    const batterySaver =
      typeof this.settings?.batterySaverGps === 'function'
        ? this.settings.batterySaverGps()
        : false;
    if (batterySaver) {
      const speed = this.gpsState().speedKph;
      const isMoving =
        typeof speed === 'number' &&
        Number.isFinite(speed) &&
        speed >= GPS_BATTERY_SAVER_MOVING_THRESHOLD_KPH;
      return isMoving ? GPS_RIDE_FREQUENCY_SECONDS : GPS_BATTERY_SAVER_STOPPED_SECONDS;
    }
    return GPS_RIDE_FREQUENCY_SECONDS;
  }

  getGpsFrequencySeconds(): number {
    return this.getFrequencySeconds();
  }

  async requestCurrentPosition(): Promise<GeolocationPosition> {
    if (!this.geoAdapter.isSupported()) {
      const errorMsg = 'Geolocation is not supported by your browser.';
      this.gpsState.update((s) => ({ ...s, loading: false, error: errorMsg }));
      throw new Error(errorMsg);
    }

    const isRide = this.getFrequencySeconds() <= 3 || this.settings?.activeTab() === 'ride';
    this.gpsState.update((s) => ({ ...s, loading: true, error: null }));

    try {
      const pos = await this.geoAdapter.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: isRide ? 5000 : 15000,
        maximumAge: isRide ? 1000 : 10000,
      });
      this.handleLocationSuccess(pos, true);
      return pos;
    } catch (err) {
      this.handleLocationError(err as GeolocationPositionError, isRide, true);
      throw err;
    }
  }

  dismissAlert(): void {
    this.gpsState.update((s) => ({ ...s, projection: null, error: null }));
  }

  dismissGpsAlert(): void {
    this.dismissAlert();
  }

  clearError(): void {
    this.gpsState.update((s) => ({ ...s, error: null }));
  }

  clearGpsError(): void {
    this.clearError();
  }

  simulateGpsLocation(lat: number, lon: number): void {
    const projection = this.routeService?.projectOntoRoute(lat, lon) ?? null;
    this.gpsState.set({
      enabled: true,
      loading: false,
      lastUpdated: new Date(),
      latitude: lat,
      longitude: lon,
      accuracyMeters: 5,
      error: null,
      projection,
    });

    if (projection && !projection.isOffRoute) {
      this.notifyMileUpdate(projection.projectedRouteMile);
    }
  }

  requestLocation(): void {
    if (!this.geoAdapter.isSupported()) {
      this.gpsState.update((s) => ({
        ...s,
        loading: false,
        error: 'Geolocation is not supported by your browser.',
      }));
      return;
    }

    if (!this.gpsState().enabled) {
      return;
    }

    this.gpsState.update((s) => ({ ...s, loading: true, error: null }));
    const isRide = this.getFrequencySeconds() <= 3 || this.settings?.activeTab() === 'ride';

    this.geoAdapter
      .getCurrentPosition({
        enableHighAccuracy: true,
        timeout: isRide ? 5000 : 15000,
        maximumAge: isRide ? 1000 : 10000,
      })
      .then((pos) => this.handleLocationSuccess(pos))
      .catch((err) => this.handleLocationError(err as GeolocationPositionError, isRide));
  }

  handleLocationSuccess(pos: GeolocationPosition, acceptWhenDisabled = false): void {
    if (!this.gpsState().enabled && !acceptWhenDisabled) {
      this.gpsState.update((s) => ({ ...s, loading: false }));
      return;
    }

    const currentGps = this.gpsState();
    const nowTime = pos.timestamp || Date.now();

    if (currentGps.lastUpdated && nowTime < currentGps.lastUpdated.getTime()) {
      return;
    }

    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    const accuracy = pos.coords.accuracy;

    const prevLat = currentGps.latitude;
    const prevLon = currentGps.longitude;
    const prevHeading = currentGps.heading ?? null;
    const prevTime = currentGps.lastUpdated ? currentGps.lastUpdated.getTime() : null;

    let speedKph: number | null = null;
    const dopplerSpeedMs = pos.coords.speed;
    if (
      typeof dopplerSpeedMs === 'number' &&
      Number.isFinite(dopplerSpeedMs) &&
      dopplerSpeedMs >= 0
    ) {
      speedKph = dopplerSpeedMs * 3.6;
    } else if (prevLat !== null && prevLon !== null && prevTime !== null) {
      const distMeters = haversineMeters(prevLat, prevLon, lat, lon);
      const deltaSec = Math.max(0.05, (nowTime - prevTime) / 1000);
      speedKph = distMeters >= 1.0 && deltaSec > 0.05 ? (distMeters / deltaSec) * 3.6 : 0;
    }

    if (speedKph !== null && speedKph < 1.0) {
      speedKph = 0;
    }

    const rawHeading =
      typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
        ? pos.coords.heading
        : null;

    let heading: number | null = null;
    const isStanding = speedKph === null || speedKph < 1.0;

    if (isStanding) {
      heading = rawHeading ?? prevHeading;
    } else if (prevLat !== null && prevLon !== null) {
      const distMeters = haversineMeters(prevLat, prevLon, lat, lon);
      heading =
        distMeters >= 2.0 ? calculateBearing(prevLat, prevLon, lat, lon) : (prevHeading ?? rawHeading);
    } else {
      heading = rawHeading ?? prevHeading;
    }

    const projection = this.routeService?.projectOntoRoute(lat, lon) ?? null;

    this.gpsState.set({
      enabled: currentGps.enabled,
      loading: false,
      lastUpdated: new Date(nowTime),
      latitude: lat,
      longitude: lon,
      previousLatitude: prevLat,
      previousLongitude: prevLon,
      accuracyMeters: accuracy,
      error: null,
      projection,
      speedKph,
      heading,
    });

    if (currentGps.enabled) {
      this.deadReckoning?.updateGpsFix(
        {
          latitude: lat,
          longitude: lon,
          timestamp: nowTime,
          projectedMile:
            projection && !projection.isOffRoute ? projection.projectedRouteMile : null,
          heading,
          accuracyMeters: accuracy,
        },
        speedKph,
      );

      // Re-evaluate adaptive battery-saver polling interval when moving state flips
      this.ensureGpsInterval();

      // Always retain 15s-sampled telemetry for the past 24h while real GPS tracking is active
      const activeRouteId =
        typeof this.routeService?.activeRouteId === 'function'
          ? this.routeService.activeRouteId()
          : null;
      this.riderTelemetry
        ?.recordFix({
          lat,
          lon,
          gpsEleM: pos.coords.altitude,
          accuracyM: accuracy,
          speedKph,
          headingDeg: heading,
          routeId: activeRouteId,
          routeKm:
            projection && !projection.isOffRoute
              ? (projection.projectedRouteKm ?? projection.projectedRouteMile * KM_PER_MILE)
              : null,
          offRoute: projection ? projection.isOffRoute : true,
          timestamp: nowTime
        })
        .catch(() => {});

      // Record live GPS breadcrumb when RideRecordingService is active
      if (this.rideRecording?.isRecording()) {
        const routeId = activeRouteId ?? this.rideRecording.activeRouteId();
        if (routeId) {
          this.rideRecording
            .recordPoint(routeId, lat, lon, pos.coords.altitude ?? 0, nowTime)
            .catch(() => {});
        }
      }

      // Gentle moving pace-calibration EMA when riding on-route in power mode
      if (
        projection &&
        !projection.isOffRoute &&
        speedKph !== null &&
        speedKph >= 4.0 &&
        typeof this.settings?.paceMode === 'function' &&
        this.settings.paceMode() === 'power'
      ) {
        this.updatePaceCalibration(projection.projectedRouteMile, speedKph);
      }
    }

    if (projection && !projection.isOffRoute) {
      this.notifyMileUpdate(projection.projectedRouteMile);
    }
  }

  handleLocationError(
    err: GeolocationPositionError,
    isRide = this.getFrequencySeconds() <= 3 || this.settings?.activeTab() === 'ride',
    acceptWhenDisabled = false,
  ): void {
    if (!this.gpsState().enabled && !acceptWhenDisabled) {
      this.gpsState.update((s) => ({ ...s, loading: false }));
      return;
    }

    const freqSeconds = this.getFrequencySeconds();
    let msg = 'Failed to retrieve current location.';
    if (err.code === err.PERMISSION_DENIED) {
      msg = 'Location permission denied. Please allow location access in your browser.';
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      msg = 'GPS signal unavailable. Please ensure GPS/location services are enabled.';
    } else if (err.code === err.TIMEOUT) {
      msg = isRide
        ? 'GPS signal weak...'
        : `GPS request timed out. Retrying in ${freqSeconds} seconds...`;
    }

    this.gpsState.update((s) => ({
      ...s,
      loading: false,
      error: msg,
    }));
  }

  startGpsInterval(): void {
    this.stopGpsInterval();
    if (typeof window === 'undefined') {
      return;
    }
    const intervalMs = this.getFrequencySeconds() * 1000;
    this.activeIntervalMs = intervalMs;
    this.gpsIntervalId = window.setInterval(() => {
      this.requestLocation();
    }, intervalMs);
  }

  stopGpsInterval(): void {
    if (this.gpsIntervalId !== null) {
      clearInterval(this.gpsIntervalId);
      this.gpsIntervalId = null;
    }
    this.activeIntervalMs = null;
  }

  restartGpsInterval(): void {
    this.startGpsInterval();
  }

  private ensureGpsInterval(): void {
    const desiredMs = this.getFrequencySeconds() * 1000;
    if (this.gpsIntervalId !== null && this.activeIntervalMs === desiredMs) {
      return;
    }
    this.startGpsInterval();
  }

  private updatePaceCalibration(routeMile: number, actualSpeedKph: number): void {
    if (
      !this.etaPhysics ||
      !this.settings ||
      typeof this.settings.paceCalibrationFactor !== 'function' ||
      typeof this.settings.setPaceCalibrationFactor !== 'function'
    ) {
      return;
    }

    const segSeconds = this.etaPhysics.calculateEtaSeconds(routeMile, routeMile + 0.1);
    if (!Number.isFinite(segSeconds) || segSeconds <= 1) {
      return;
    }
    const predictedSpeedKph = (0.1609344 / segSeconds) * 3600;
    if (!Number.isFinite(predictedSpeedKph) || predictedSpeedKph < 2.0) {
      return;
    }

    const sampleRatio = Math.max(0.6, Math.min(1.5, actualSpeedKph / predictedSpeedKph));
    const currentFactor = this.settings.paceCalibrationFactor();
    const alpha = 0.08;
    const nextFactor = Math.max(
      0.6,
      Math.min(1.5, Math.round((currentFactor * (1 - alpha) + sampleRatio * alpha) * 1000) / 1000),
    );
    this.settings.setPaceCalibrationFactor(nextFactor);
  }

  private notifyMileUpdate(mile: number): void {
    for (const listener of this.mileUpdateListeners) {
      listener(mile);
    }
  }
}
