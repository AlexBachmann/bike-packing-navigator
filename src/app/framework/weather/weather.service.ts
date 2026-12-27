import {
  Injectable,
  OnDestroy,
  Signal,
  WritableSignal,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { calculateRelativeWind, getCoordinateAtKm } from '../../data/math/geo-math';
import { KM_PER_MILE } from '../../data/math/units';
import { Climb } from '../../data/models/elevation.model';
import {
  CachedRouteWeather,
  ClimbWeatherForecast,
  DailySunTimes,
  RawClimbForecastData,
  RawClimbPointForecast,
  TwoHourWeatherOutlook,
  WeatherCurrentConditions,
  WeatherSegment,
} from '../../data/models/weather.model';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { WEATHER_THROTTLE_MS, WeatherCacheService } from '../../system/storage/weather-cache.service';
import {
  OpenMeteoHourlyResponse,
  OpenMeteoPointResponse,
  WEATHER_SEGMENT_STEP_KM,
  WeatherApiClientService,
} from '../../system/weather/weather-api-client.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { SmartPowerService, SmartWeatherLookup } from '../physics/smart-power.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { ClimbWeatherService } from './climb-weather.service';
import {
  TrailWeatherOutlookService,
  WeatherConditionsSnapshot,
} from './trail-weather-outlook.service';

export { WEATHER_THROTTLE_MS, WEATHER_SEGMENT_STEP_KM };
export type { OpenMeteoHourlyResponse, OpenMeteoPointResponse, WeatherConditionsSnapshot };

export const WEATHER_CACHE_MAX_DISTANCE_KM = 50;

@Injectable({
  providedIn: 'root',
})
export class WeatherService implements OnDestroy {
  private readonly networkStatus = inject(NetworkStatusService);
  private readonly routeData = inject(RouteDataService);
  private readonly settings = inject(SettingsService);
  private readonly etaPhysics = inject(EtaPhysicsService);
  private readonly smartPower = inject(SmartPowerService, { optional: true });

  readonly apiClient = inject(WeatherApiClientService);
  readonly cacheService = inject(WeatherCacheService);
  readonly climbWeather = inject(ClimbWeatherService);
  readonly trailOutlook = inject(TrailWeatherOutlookService);

  readonly currentWeather: WritableSignal<WeatherCurrentConditions | null> =
    this.trailOutlook.currentWeather;
  readonly segmentForecasts: WritableSignal<WeatherSegment[]> = this.trailOutlook.segmentForecasts;
  readonly rawClimbData: WritableSignal<RawClimbForecastData[]> = this.climbWeather.rawClimbData;
  readonly lastUpdated: WritableSignal<number | null> = this.cacheService.lastUpdated;
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly minutesUntilNextAllowedRefresh: Signal<number> =
    this.cacheService.minutesUntilNextAllowedRefresh;
  readonly isStale: Signal<boolean> = this.cacheService.isStale;
  readonly climbWeatherForecasts: Signal<Record<string, ClimbWeatherForecast>> =
    this.climbWeather.climbWeatherForecasts;
  readonly twoHourOutlook: Signal<TwoHourWeatherOutlook> = this.trailOutlook.twoHourOutlook;

  private readonly weatherPhysicsLookup = (
    routeKm: number,
    etaSeconds: number,
    travelBearingDeg: number,
  ) =>
    this.buildPhysicsWeatherConditions(
      routeKm,
      Math.floor(Date.now() / 1000 + Math.max(0, etaSeconds)),
      travelBearingDeg,
    );

  private readonly smartWeatherLookup: SmartWeatherLookup = (
    routeKm: number,
    timestampMs: number,
    travelBearingDeg: number,
  ) =>
    this.buildPhysicsWeatherConditions(
      routeKm,
      Math.floor(timestampMs / 1000),
      travelBearingDeg,
    );

  private buildPhysicsWeatherConditions(
    routeKm: number,
    arrivalUnixSec: number,
    travelBearingDeg: number,
  ) {
    if (this.segmentForecasts().length === 0 && !this.currentWeather()) {
      return null;
    }
    const cond = this.trailOutlook.getConditionsAtKmAndTimestamp(routeKm, arrivalUnixSec);
    const rel = calculateRelativeWind(
      travelBearingDeg,
      cond.windDirectionDeg,
      cond.windSpeedKmh,
    );
    return {
      headwindMs: rel.headwindKmh / 3.6,
      rainMmH: cond.precipitationMm,
      soilMoisture: cond.soilMoisture,
      apparentTempC: cond.apparentTempC ?? cond.tempC,
    };
  }

  constructor() {
    if (typeof this.etaPhysics?.registerWeatherLookup === 'function') {
      this.etaPhysics.registerWeatherLookup(this.weatherPhysicsLookup);
    }
    if (typeof this.smartPower?.registerWeatherLookup === 'function') {
      this.smartPower.registerWeatherLookup(this.smartWeatherLookup);
    }

    effect(() => {
      const routeId =
        typeof this.routeData.activeRouteId === 'function' ? this.routeData.activeRouteId() : null;
      const pts =
        typeof this.routeData.trackPoints === 'function' ? this.routeData.trackPoints() : [];
      if (!routeId || pts.length === 0) {
        untracked(() => this.clearState());
        return;
      }

      untracked(() => {
        const cacheFreshForLocation = this.loadCachedWeather(routeId);
        this.autoFetchIfEligible(routeId, !cacheFreshForLocation);
      });
    });
  }

  ngOnDestroy(): void {
    if (typeof this.etaPhysics?.registerWeatherLookup === 'function') {
      this.etaPhysics.registerWeatherLookup(null);
    }
    if (typeof this.smartPower?.registerWeatherLookup === 'function') {
      this.smartPower.registerWeatherLookup(null);
    }
  }

  getClimbForecast(climbId: string): ClimbWeatherForecast | null {
    return this.climbWeather.getClimbForecast(climbId);
  }

  loadCachedWeather(routeId: string): boolean {
    const cached = this.cacheService.loadCachedWeather(routeId);
    if (!cached || cached.routeId !== routeId) {
      return false;
    }

    const currentKm = (this.settings.currentLocationMile() ?? 0) * KM_PER_MILE;
    const isTooFar =
      typeof cached.riderKm === 'number' &&
      Number.isFinite(cached.riderKm) &&
      Math.abs(cached.riderKm - currentKm) > WEATHER_CACHE_MAX_DISTANCE_KM;

    if (cached.segments?.length > 0) {
      this.segmentForecasts.set(cached.segments);
      this.currentWeather.set(cached.segments[0].current);
    }
    if (cached.rawClimbs?.length) {
      this.rawClimbData.set(cached.rawClimbs);
    }

    return !isTooFar;
  }

  getUpcomingClimbsIn24h(): Climb[] {
    return this.climbWeather.getUpcomingClimbsIn24h();
  }

  generateClimbSamplePoints(
    climb: Climb,
    trackPoints: [number, number, number, number, number][],
  ) {
    return this.climbWeather.generateClimbSamplePoints(climb, trackPoints);
  }

  getCoordinateAtKm(km: number, trackPoints: [number, number, number, number, number][]) {
    return getCoordinateAtKm(km, trackPoints);
  }

  getWeatherAtKmAndTimestamp(routeKm: number, arrivalUnix: number) {
    return this.trailOutlook.getWeatherAtKmAndTimestamp(routeKm, arrivalUnix);
  }

  getConditionsAtKmAndTimestamp(routeKm: number, arrivalUnix: number): WeatherConditionsSnapshot {
    return this.trailOutlook.getConditionsAtKmAndTimestamp(routeKm, arrivalUnix);
  }

  getDailySunForKm(routeKm: number, date?: Date): DailySunTimes | null {
    return this.trailOutlook.getDailySunForKm(routeKm, date);
  }

  async refreshWeather(force = false): Promise<boolean> {
    const routeId =
      typeof this.routeData.activeRouteId === 'function' ? this.routeData.activeRouteId() : null;
    const pts =
      typeof this.routeData.trackPoints === 'function' ? this.routeData.trackPoints() : [];
    if (!routeId || pts.length === 0) return false;

    if (this.cacheService.isThrottled(force)) {
      return false;
    }

    if (!this.networkStatus.isOnline()) {
      this.error.set('Offline - showing cached forecast');
      return false;
    }

    const currentMile = this.settings.currentLocationMile() ?? 0;
    const currentKm = currentMile * KM_PER_MILE;
    const totalKm = this.routeData.totalDistanceKm || pts[pts.length - 1][3];

    const speedMph = this.settings.avgSpeedMph() || 10;
    const speedKmh = speedMph * KM_PER_MILE;
    const estimated24hDistanceKm = Math.max(150, Math.min(250, Math.round(speedKmh * 12)));
    const endKm = Math.min(totalKm, currentKm + estimated24hDistanceKm);

    const sampleKms: number[] = [Math.min(totalKm, currentKm)];
    let nextKm =
      Math.floor((currentKm + WEATHER_SEGMENT_STEP_KM) / WEATHER_SEGMENT_STEP_KM) *
      WEATHER_SEGMENT_STEP_KM;
    while (nextKm <= endKm && sampleKms.length < 5) {
      if (nextKm > currentKm + 5) {
        sampleKms.push(Math.min(totalKm, nextKm));
      }
      nextKm += WEATHER_SEGMENT_STEP_KM;
    }

    if (sampleKms.length === 1 && currentKm + 20 < totalKm) {
      sampleKms.push(Math.min(totalKm, currentKm + WEATHER_SEGMENT_STEP_KM));
    }

    const corridorCoordinates = sampleKms.map((km) => this.getCoordinateAtKm(km, pts));

    const upcomingClimbs = this.getUpcomingClimbsIn24h();
    const climbSampleMap = new Map<
      string,
      ReturnType<ClimbWeatherService['generateClimbSamplePoints']>
    >();
    const allClimbPoints: ReturnType<ClimbWeatherService['generateClimbSamplePoints']> = [];

    for (const climb of upcomingClimbs) {
      const climbPts = this.generateClimbSamplePoints(climb, pts);
      climbSampleMap.set(climb.id, climbPts);
      allClimbPoints.push(...climbPts);
    }

    const allCoordsToFetch = [
      ...corridorCoordinates,
      ...allClimbPoints.map((p) => ({ lat: p.lat, lon: p.lon })),
    ];

    this.isLoading.set(true);
    this.error.set(null);

    try {
      const pointResponses = await this.apiClient.fetchPointsBatch(allCoordsToFetch);

      const activeAfterFetch =
        typeof this.routeData.activeRouteId === 'function' ? this.routeData.activeRouteId() : null;
      if (activeAfterFetch !== routeId) {
        return false;
      }

      const segments: WeatherSegment[] = [];
      for (let i = 0; i < sampleKms.length; i++) {
        const km = sampleKms[i];
        const coord = corridorCoordinates[i];
        const res = pointResponses[i] || pointResponses[0];
        segments.push(this.apiClient.parseSegmentForecast(km, coord, res, i === 0, currentMile));
      }

      let responseOffset = sampleKms.length;
      const rawClimbs: RawClimbForecastData[] = [];

      for (const climb of upcomingClimbs) {
        const climbPts = climbSampleMap.get(climb.id) || [];
        const points: RawClimbPointForecast[] = [];

        for (const pt of climbPts) {
          const res = pointResponses[responseOffset++] || pointResponses[0];
          points.push(this.apiClient.parseRawClimbPointForecast(pt, res));
        }

        rawClimbs.push({
          climbId: climb.id,
          climbName: climb.name,
          startMile: climb.startMile,
          endMile: climb.endMile,
          startKm: climb.startKm,
          endKm: climb.endKm,
          points,
        });
      }

      this.segmentForecasts.set(segments);
      if (segments.length > 0) {
        this.currentWeather.set(segments[0].current);
      }
      this.rawClimbData.set(rawClimbs);
      const now = Date.now();
      this.lastUpdated.set(now);

      const cachedPayload: CachedRouteWeather = {
        routeId,
        lastFetchedTimestamp: now,
        riderKm: currentKm,
        segments,
        rawClimbs,
      };
      this.cacheService.saveCachedWeather(cachedPayload);
      this.smartPower?.recompute();

      this.isLoading.set(false);
      return true;
    } catch (err: any) {
      const activeAfterError =
        typeof this.routeData.activeRouteId === 'function' ? this.routeData.activeRouteId() : null;
      if (activeAfterError === routeId) {
        console.error('Failed to fetch Open-Meteo weather', err);
        this.error.set('Failed to update weather: ' + (err?.message || 'Network error'));
        this.isLoading.set(false);
      }
      return false;
    }
  }

  private clearState(): void {
    this.currentWeather.set(null);
    this.segmentForecasts.set([]);
    this.rawClimbData.set([]);
    this.lastUpdated.set(null);
    this.error.set(null);
  }

  private autoFetchIfEligible(_routeId: string, forceForDistance = false): void {
    if (!this.networkStatus.isOnline()) return;
    if (forceForDistance || !this.cacheService.isThrottled(false)) {
      this.refreshWeather(forceForDistance);
    }
  }
}
