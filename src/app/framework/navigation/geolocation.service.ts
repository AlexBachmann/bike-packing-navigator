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
import { GpsState, ProjectionResult } from '../../data/models/waypoint.model';
import { GeolocationAdapterService } from '../../system/sensors/geolocation-adapter.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { DeadReckoningService } from './dead-reckoning.service';

export const GPS_RIDE_FREQUENCY_SECONDS = 1;
export const GPS_DEFAULT_FREQUENCY_SECONDS = 30;

@Injectable({
  providedIn: 'root',
})
export class GeolocationService implements OnDestroy {
  private readonly geoAdapter = inject(GeolocationAdapterService);
  private readonly routeService = inject(RouteDataService, { optional: true });
  private readonly deadReckoning = inject(DeadReckoningService, { optional: true });
  private readonly settings = inject(SettingsService, { optional: true });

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
      if (this.isTracking()) {
        this.ensureGpsInterval();
      }
    });
  }

  ngOnDestroy(): void {
    this.stopTracking();
    this.mileUpdateListeners.clear();
  }

  /**
   * Registers a callback invoked whenever an on-route GPS fix snaps the rider's position.
   * Supports multiple concurrent listeners. Returns an unsubscribe function.
   */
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
    return this.settings?.activeTab() === 'ride'
      ? GPS_RIDE_FREQUENCY_SECONDS
      : GPS_DEFAULT_FREQUENCY_SECONDS;
  }

  getGpsFrequencySeconds(): number {
    return this.getFrequencySeconds();
  }

  /**
   * Requests a one-shot current location via Promise.
   * Works even when continuous tracking is not currently enabled.
   */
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

    // 1. Prefer valid hardware Doppler speed; fall back to haversine when null/NaN/negative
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

    // 2. Calculate Heading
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

    // 3. Project onto Route
    const projection = this.routeService?.projectOntoRoute(lat, lon) ?? null;

    // 4. Update State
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

    // 5. Feed Dead Reckoning only while continuous tracking is enabled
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
    }

    // 6. Notify On-Route Mile Update Listeners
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

  private notifyMileUpdate(mile: number): void {
    for (const listener of this.mileUpdateListeners) {
      listener(mile);
    }
  }
}
