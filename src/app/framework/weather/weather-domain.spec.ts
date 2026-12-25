import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { WeatherCacheService } from '../../system/storage/weather-cache.service';
import { WeatherApiClientService } from '../../system/weather/weather-api-client.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { ClimbWeatherService, parseForecastTimestampUnixSec } from './climb-weather.service';
import { TrailWeatherOutlookService } from './trail-weather-outlook.service';
import { WeatherService } from './weather.service';

describe('Framework Weather Domain', () => {
  it('should parse both unix timestamps and ISO strings in ClimbWeatherService', () => {
    const iso = '2026-06-15T12:00:00Z';
    const expectedUnix = Math.floor(new Date(iso).getTime() / 1000);
    expect(parseForecastTimestampUnixSec(expectedUnix)).toBe(expectedUnix);
    expect(parseForecastTimestampUnixSec(iso)).toBe(expectedUnix);
    expect(Number.isNaN(parseForecastTimestampUnixSec('invalid-date'))).toBe(true);

    TestBed.configureTestingModule({
      providers: [
        ClimbWeatherService,
        { provide: RouteDataService, useValue: { climbs: signal([]) } },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: signal(0),
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
            avgSpeedMph: signal(10),
          },
        },
        { provide: EtaPhysicsService, useValue: { cacheVersion: signal(0), calculateEtaSeconds: () => 0 } },
      ],
    });
    const climbService = TestBed.inject(ClimbWeatherService);
    climbService.rawClimbData.set([
      {
        climbId: 'c1',
        climbName: 'Pass',
        startMile: 0,
        endMile: 5,
        startKm: 0,
        endKm: 8,
        points: [
          {
            climbKm: 0,
            routeKm: 2,
            routeMile: 1.2,
            lat: 45,
            lon: -110,
            elevationM: 2000,
            hourly: {
              time: ['2026-06-15T10:00:00Z', '2026-06-15T12:00:00Z'] as any,
              weather_code: [0, 95],
              temperature_2m: [18, 8],
              precipitation: [0, 5],
              wind_speed_10m: [10, 40],
              wind_direction_10m: [180, 270],
            },
          },
        ],
      },
    ]);

    const result = climbService.getClimbWeatherAtKmAndTimestamp(2, expectedUnix);
    expect(result?.weatherCode).toBe(95);
    expect(result?.tempC).toBe(8);
  });

  it('should look backward near route end for bearing so it does not snap to 0° North', () => {
    // Eastbound route ending at 10km (bearing ~90°, NOT 0°!)
    const track: [number, number, number, number, number][] = [
      [45.0, -110.0, 1000, 0.0, 0.0],
      [45.0, -109.873, 1000, 10.0, 6.2137],
    ];
    TestBed.configureTestingModule({
      providers: [
        TrailWeatherOutlookService,
        {
          provide: RouteDataService,
          useValue: {
            trackPoints: signal(track),
            totalKmSignal: signal(10.0),
            totalDistanceKm: 10.0,
            totalDistanceMiles: 6.2137,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: signal(6.15), // ~9.9 km (within 0.3 km of route end)
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
            avgSpeedMph: signal(10),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            cacheVersion: signal(0),
            calculateEtaSeconds: () => 60,
            getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'gravel', tracktype: 'grade2' }),
          },
        },
        {
          provide: ClimbWeatherService,
          useValue: {
            rawClimbData: signal([]),
            getClimbWeatherAtKmAndTimestamp: () => null,
          },
        },
      ],
    });
    const outlook = TestBed.inject(TrailWeatherOutlookService);
    // Eastbound rider + wind blowing from East (90°) = direct headwind (30 km/h)
    // If bearing wrongly snapped to 0° North, headwind would be 0 km/h!
    outlook.segmentForecasts.set([
      {
        km: 10,
        mile: 6.2,
        label: 'End',
        lat: 45,
        lon: -109.873,
        elevationM: 1000,
        current: {
          time: new Date().toISOString(),
          tempC: 15,
          tempF: 59,
          precipitationMm: 0,
          precipitationInches: 0,
          windSpeedKmh: 30,
          windSpeedMph: 18.6,
          windDirectionDeg: 90,
          windCardinal: 'E',
          weatherCode: 0,
          weatherDescription: 'Clear',
          weatherIcon: '☀️',
        },
        hourly24h: [],
      },
    ]);

    expect(outlook.twoHourOutlook().alertKind).toBe('headwind');
  });

  it('should discard stale fetch response when activeRouteId changes mid-flight and reject cache >50km away', async () => {
    const activeRouteId = signal<string | null>('route-a');
    const trackPts = signal<[number, number, number, number, number][]>([
      [45, -110, 1000, 0, 0],
      [46, -110, 1000, 100, 62.137],
    ]);
    const currentMile = signal(0);
    let resolveFetch!: (value: any[]) => void;

    const apiMock = {
      fetchPointsBatch: vi.fn(
        () => new Promise<any[]>((resolve) => (resolveFetch = resolve)),
      ),
      parseSegmentForecast: vi.fn(),
      parseRawClimbPointForecast: vi.fn(),
    };
    const cacheMock = {
      lastUpdated: signal<number | null>(null),
      minutesUntilNextAllowedRefresh: signal(0),
      isStale: signal(false),
      isThrottled: vi.fn(() => false),
      loadCachedWeather: vi.fn(() => ({
        routeId: 'route-a',
        lastFetchedTimestamp: Date.now(),
        riderKm: 100, // 100km away from currentKm=0 -> >50km
        segments: [{ km: 100, current: { weatherCode: 0, tempC: 20 } }],
        rawClimbs: [],
      })),
      saveCachedWeather: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        WeatherService,
        { provide: NetworkStatusService, useValue: { isOnline: signal(true) } },
        {
          provide: RouteDataService,
          useValue: {
            activeRouteId,
            trackPoints: trackPts,
            totalDistanceKm: 100,
            climbs: signal([]),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: currentMile,
            avgSpeedMph: signal(10),
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: { cacheVersion: signal(0), calculateEtaSeconds: () => 0, getSurfaceAtKm: () => ({ roadClass: '', surface: '', tracktype: '' }) },
        },
        { provide: WeatherApiClientService, useValue: apiMock },
        { provide: WeatherCacheService, useValue: cacheMock },
        ClimbWeatherService,
        TrailWeatherOutlookService,
      ],
    });

    const weather = TestBed.inject(WeatherService);
    expect(weather.loadCachedWeather('route-a')).toBe(false);

    const refreshPromise = weather.refreshWeather(true);
    activeRouteId.set('route-b');
    resolveFetch([{}]);
    const updated = await refreshPromise;

    expect(updated).toBe(false);
    expect(apiMock.parseSegmentForecast).not.toHaveBeenCalled();
    expect(cacheMock.saveCachedWeather).not.toHaveBeenCalled();
  });
});
