import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { DailySunTimes, WeatherHourPoint, WeatherSegment } from '../../data/models/weather.model';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';

export const WEATHER_STALE_TICK_MS = 30_000;

export interface DailySummaryRow {
  date: string;
  label: string;
  icon: string;
  description: string;
  minTempC: number;
  maxTempC: number;
  minTempF: number;
  maxTempF: number;
  totalPrecipMm: number;
  totalPrecipInches: number;
  maxWindKmh: number;
  maxWindMph: number;
  maxGustKmh?: number;
  maxGustMph?: number;
  maxUvIndex?: number;
  maxSoilMoisture?: number;
  sunrise?: string;
  sunset?: string;
}

@Injectable()
export class WeatherForecastViewModel implements OnDestroy {
  readonly weatherService = inject(WeatherService);
  readonly settingsService = inject(SettingsService);

  private tickTimer: ReturnType<typeof setInterval> | null = null;
  readonly nowTick = signal<number>(Date.now());

  readonly selectedSegmentIndex = signal<number>(0);
  readonly forecastRange = signal<'24h' | '7d'>('24h');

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

  readonly activeDailySun = computed<DailySunTimes | null>(() => {
    const seg = this.activeSegment();
    if (!seg || typeof this.weatherService.getDailySunForKm !== 'function') return null;
    return this.weatherService.getDailySunForKm(seg.km);
  });

  readonly hasLapseRateNote = computed<boolean>(() => {
    const seg = this.activeSegment();
    return !!seg && seg.elevationM >= 500;
  });

  readonly dailySummaries7d = computed<DailySummaryRow[]>(() => {
    const seg = this.activeSegment();
    const hours: WeatherHourPoint[] = seg?.hourly7d ?? [];
    if (!seg || hours.length === 0) return [];

    const byDate = new Map<string, WeatherHourPoint[]>();
    for (const h of hours) {
      const dateKey = (h.time || '').slice(0, 10);
      if (!dateKey) continue;
      const list = byDate.get(dateKey);
      if (list) list.push(h);
      else byDate.set(dateKey, [h]);
    }

    const rows: DailySummaryRow[] = [];
    for (const [date, pts] of byDate.entries()) {
      let minC = Infinity;
      let maxC = -Infinity;
      let precipMm = 0;
      let maxWind = 0;
      let maxGust: number | undefined;
      let maxUv: number | undefined;
      let maxSoil: number | undefined;
      let repPt = pts[Math.floor(pts.length / 2)] || pts[0];

      for (const p of pts) {
        if (p.tempC < minC) minC = p.tempC;
        if (p.tempC > maxC) maxC = p.tempC;
        precipMm += p.precipitationMm || 0;
        if (p.windSpeedKmh > maxWind) maxWind = p.windSpeedKmh;
        if (typeof p.windGustsKmh === 'number') {
          maxGust = maxGust === undefined ? p.windGustsKmh : Math.max(maxGust, p.windGustsKmh);
        }
        if (typeof p.uvIndex === 'number') {
          maxUv = maxUv === undefined ? p.uvIndex : Math.max(maxUv, p.uvIndex);
        }
        if (typeof p.soilMoisture === 'number') {
          maxSoil = maxSoil === undefined ? p.soilMoisture : Math.max(maxSoil, p.soilMoisture);
        }
        if (p.weatherCode > repPt.weatherCode) repPt = p;
      }

      const dObj = new Date(`${date}T12:00:00Z`);
      const label = Number.isNaN(dObj.getTime())
        ? date
        : dObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

      const sun =
        typeof this.weatherService.getDailySunForKm === 'function'
          ? this.weatherService.getDailySunForKm(seg.km, dObj)
          : null;

      rows.push({
        date,
        label,
        icon: repPt.weatherIcon,
        description: repPt.weatherDescription,
        minTempC: Math.round(minC),
        maxTempC: Math.round(maxC),
        minTempF: Math.round((minC * 9) / 5 + 32),
        maxTempF: Math.round((maxC * 9) / 5 + 32),
        totalPrecipMm: Math.round(precipMm * 10) / 10,
        totalPrecipInches: Math.round((precipMm / 25.4) * 100) / 100,
        maxWindKmh: Math.round(maxWind),
        maxWindMph: Math.round(maxWind * MILES_PER_KM),
        ...(maxGust !== undefined ? { maxGustKmh: Math.round(maxGust), maxGustMph: Math.round(maxGust * MILES_PER_KM) } : {}),
        ...(maxUv !== undefined ? { maxUvIndex: Math.round(maxUv * 10) / 10 } : {}),
        ...(maxSoil !== undefined ? { maxSoilMoisture: Math.round(maxSoil * 100) / 100 } : {}),
        ...(sun ? { sunrise: this.formatHourTime(sun.sunrise), sunset: this.formatHourTime(sun.sunset) } : {}),
      });
    }

    return rows.slice(0, 7);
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

  setForecastRange(range: '24h' | '7d'): void {
    this.forecastRange.set(range);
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
