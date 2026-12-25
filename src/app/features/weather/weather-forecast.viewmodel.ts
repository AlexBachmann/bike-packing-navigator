import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { WeatherSegment } from '../../data/models/weather.model';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';

export const WEATHER_STALE_TICK_MS = 30_000;

@Injectable()
export class WeatherForecastViewModel implements OnDestroy {
  readonly weatherService = inject(WeatherService);
  readonly settingsService = inject(SettingsService);

  private tickTimer: ReturnType<typeof setInterval> | null = null;
  readonly nowTick = signal<number>(Date.now());

  readonly selectedSegmentIndex = signal<number>(0);

  readonly currentWeather = this.weatherService.currentWeather;
  readonly segmentForecasts = this.weatherService.segmentForecasts;
  readonly twoHourOutlook = this.weatherService.twoHourOutlook;
  readonly isLoading = this.weatherService.isLoading;
  readonly error = this.weatherService.error;
  readonly lastUpdated = this.weatherService.lastUpdated;
  readonly isStale = this.weatherService.isStale;
  readonly minutesUntilNextAllowedRefresh = this.weatherService.minutesUntilNextAllowedRefresh;

  readonly isMiles = computed(() => this.settingsService.distanceUnit() === 'miles');
  readonly segments = computed(() => this.segmentForecasts());

  readonly activeSegment = computed<WeatherSegment | null>(() => {
    const segs = this.segments();
    if (segs.length === 0) return null;
    const idx = Math.min(this.selectedSegmentIndex(), segs.length - 1);
    return segs[Math.max(0, idx)];
  });

  readonly lastUpdatedFormatted = computed(() => {
    const now = this.nowTick();
    const ts = this.lastUpdated();
    if (!ts) return 'Never';
    const minsAgo = Math.max(0, Math.floor((now - ts) / 60000));
    if (minsAgo < 1) return 'Just now';
    if (minsAgo < 60) return `${minsAgo}m ago`;
    const hoursAgo = Math.floor(minsAgo / 60);
    return `${hoursAgo}h ${minsAgo % 60}m ago`;
  });

  constructor() {
    if (typeof window !== 'undefined') {
      this.tickTimer = window.setInterval(() => {
        this.nowTick.set(Date.now());
      }, WEATHER_STALE_TICK_MS);
    }
  }

  ngOnDestroy(): void {
    this.destroy();
  }

  destroy(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  selectSegment(index: number): void {
    this.selectedSegmentIndex.set(Math.max(0, index));
  }

  refresh(force = false): Promise<boolean> {
    this.nowTick.set(Date.now());
    return this.weatherService.refreshWeather(force);
  }

  formatHourTime(isoTime: string): string {
    if (!isoTime) return '';
    const parts = isoTime.split('T');
    if (parts.length < 2) return isoTime;
    return parts[1].slice(0, 5);
  }

  formatDistance(km: number): string {
    return this.isMiles() ? `${(km * MILES_PER_KM).toFixed(1)} mi` : `${km.toFixed(1)} km`;
  }

  formatSpeed(kmh: number): string {
    return this.isMiles()
      ? `${Math.round(kmh * MILES_PER_KM)} mph`
      : `${Math.round(kmh)} km/h`;
  }

  formatPrecip(mm: number): string {
    return this.isMiles() ? `${(mm / 25.4).toFixed(2)} in` : `${mm.toFixed(1)} mm`;
  }

  /** Helper returning KM_PER_MILE conversion if needed by views. */
  toKm(miles: number): number {
    return miles * KM_PER_MILE;
  }
}
