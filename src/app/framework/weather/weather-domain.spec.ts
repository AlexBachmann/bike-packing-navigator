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

  it('should pass through expanded hourly fields in ClimbWeatherService when present and fall back safely when omitted', () => {
    const iso = '2026-06-15T12:00:00Z';
    const expectedUnix = Math.floor(new Date(iso).getTime() / 1000);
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
        climbId: 'c-ext',
        climbName: 'High Pass',
        startMile: 0,
        endMile: 5,
        startKm: 0,
        endKm: 8,
        points: [
          {
            climbKm: 0,
            routeKm: 3,
            routeMile: 1.86,
            lat: 45,
            lon: -110,
            elevationM: 3200,
            hourly: {
              time: [expectedUnix],
              weather_code: [73],
              temperature_2m: [-2],
              precipitation: [2.5],
              wind_speed_10m: [25],
              wind_direction_10m: [270],
              wind_gusts_10m: [62],
              apparent_temperature: [-9],
              relative_humidity_2m: [88],
              precipitation_probability: [90],
              soil_moisture_0_to_7cm: [0.42],
              freezing_level_height: [2900],
              snowfall: [1.8],
              uv_index: [4],
              visibility: [400],
            } as any,
          },
        ],
      },
    ]);

    const res = climbService.getClimbWeatherAtKmAndTimestamp(3, expectedUnix);
    expect(res?.windGustsKmh).toBe(62);
    expect(res?.apparentTempC).toBe(-9);
    expect(res?.relativeHumidity).toBe(88);
    expect(res?.precipProbability).toBe(90);
    expect(res?.soilMoisture).toBe(0.42);
    expect(res?.freezingLevelM).toBe(2900);
    expect(res?.snowfallCm).toBe(1.8);
    expect(res?.uvIndex).toBe(4);
    expect(res?.visibilityM).toBe(400);
  });

  it('should read hourly7d beyond 24h and fall back to offline computeSolarTimes for getDailySunForKm', () => {
    const track: [number, number, number, number, number][] = [
      [45.0, -110.0, 2200, 0.0, 0.0],
      [45.0, -109.8, 2500, 15.0, 9.32],
    ];
    TestBed.configureTestingModule({
      providers: [
        TrailWeatherOutlookService,
        {
          provide: RouteDataService,
          useValue: {
            trackPoints: signal(track),
            totalKmSignal: signal(15.0),
            totalDistanceKm: 15.0,
            totalDistanceMiles: 9.32,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: signal(0),
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
            avgSpeedMph: signal(10),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            cacheVersion: signal(0),
            calculateEtaSeconds: () => 600,
            getSurfaceAtKm: () => ({ roadClass: 'track', surface: 'dirt', tracktype: 'grade4' }),
          },
        },
        {
          provide: ClimbWeatherService,
          useValue: { rawClimbData: signal([]), getClimbWeatherAtKmAndTimestamp: () => null },
        },
      ],
    });
    const outlook = TestBed.inject(TrailWeatherOutlookService);
    const future72hIso = '2026-06-18T15:00:00Z';
    const future72hUnix = Math.floor(new Date(future72hIso).getTime() / 1000);

    outlook.segmentForecasts.set([
      {
        km: 5,
        mile: 3.1,
        label: 'Seg',
        lat: 45.0,
        lon: -110.0,
        elevationM: 2200,
        current: {
          time: '2026-06-15T15:00:00Z',
          tempC: 18,
          tempF: 64,
          precipitationMm: 0,
          precipitationInches: 0,
          windSpeedKmh: 5,
          windSpeedMph: 3.1,
          windDirectionDeg: 0,
          windCardinal: 'N',
          weatherCode: 0,
          weatherDescription: 'Clear',
          weatherIcon: '☀️',
        },
        hourly24h: [],
        hourly7d: [
          {
            time: future72hIso,
            tempC: 7,
            tempF: 45,
            precipitationMm: 3.2,
            precipitationInches: 0.13,
            windSpeedKmh: 28,
            windSpeedMph: 17.4,
            windDirectionDeg: 270,
            windCardinal: 'W',
            weatherCode: 63,
            weatherDescription: 'Moderate rain',
            weatherIcon: '🌧️',
            windGustsKmh: 58,
            apparentTempC: 3,
            soilMoisture: 0.41,
            freezingLevelM: 2400,
            uvIndex: 2,
          },
        ],
      },
    ]);

    const cond = outlook.getConditionsAtKmAndTimestamp(5, future72hUnix);
    expect(cond.tempC).toBe(7);
    expect(cond.windGustsKmh).toBe(58);
    expect(cond.soilMoisture).toBe(0.41);
    expect(cond.freezingLevelM).toBe(2400);

    // Offline fallback solar ephemeris (no dailySun array set)
    const fallbackSun = outlook.getDailySunForKm(5, new Date('2026-06-21T12:00:00Z'));
    expect(fallbackSun).not.toBeNull();
    expect(fallbackSun?.date).toBe('2026-06-21');
    expect(fallbackSun?.sunrise).toContain('2026-06-21T');
    expect(fallbackSun?.sunset).toContain('2026-06-21T');

    // Open-Meteo dailySun takes precedence
    outlook.segmentForecasts.update((segs) => [
      {
        ...segs[0],
        dailySun: [{ date: '2026-06-21', sunrise: '2026-06-21T05:31', sunset: '2026-06-21T21:14' }],
      },
    ]);
    const apiSun = outlook.getDailySunForKm(5, new Date('2026-06-21T12:00:00Z'));
    expect(apiSun?.sunrise).toBe('2026-06-21T05:31');
    expect(apiSun?.sunset).toBe('2026-06-21T21:14');
  });

  it('should trigger freezing, soil-moisture mud, wind_gusts, and heat_uv hazard tiers in twoHourOutlook', () => {
    const nowIso = new Date().toISOString();
    const surfaceSig = signal({ roadClass: 'track', surface: 'dirt', tracktype: 'grade4' });
    const track: [number, number, number, number, number][] = [
      [45.0, -110.0, 3100, 0.0, 0.0],
      [45.0, -109.9, 3100, 8.0, 4.97],
    ];
    TestBed.configureTestingModule({
      providers: [
        TrailWeatherOutlookService,
        {
          provide: RouteDataService,
          useValue: {
            trackPoints: signal(track),
            totalKmSignal: signal(8.0),
            totalDistanceKm: 8.0,
            totalDistanceMiles: 4.97,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: signal(0),
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
            avgSpeedMph: signal(10),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            cacheVersion: signal(0),
            calculateEtaSeconds: () => 300,
            getSurfaceAtKm: () => surfaceSig(),
          },
        },
        {
          provide: ClimbWeatherService,
          useValue: { rawClimbData: signal([]), getClimbWeatherAtKmAndTimestamp: () => null },
        },
      ],
    });
    const outlook = TestBed.inject(TrailWeatherOutlookService);
    const setHour = (overrides: Record<string, unknown>) => {
      outlook.segmentForecasts.set([
        {
          km: 0,
          mile: 0,
          label: 'Now',
          lat: 45,
          lon: -110,
          elevationM: 3100,
          current: {
            time: nowIso,
            tempC: 15,
            tempF: 59,
            precipitationMm: 0,
            precipitationInches: 0,
            windSpeedKmh: 5,
            windSpeedMph: 3.1,
            windDirectionDeg: 0,
            windCardinal: 'N',
            weatherCode: 0,
            weatherDescription: 'Clear',
            weatherIcon: '☀️',
          },
          hourly24h: [
            {
              time: nowIso,
              tempC: 15,
              tempF: 59,
              precipitationMm: 0,
              precipitationInches: 0,
              windSpeedKmh: 5,
              windSpeedMph: 3.1,
              windDirectionDeg: 0,
              windCardinal: 'N',
              weatherCode: 0,
              weatherDescription: 'Clear',
              weatherIcon: '☀️',
              ...overrides,
            } as any,
          ],
        },
      ]);
    };

    // Freezing level <= trail elevation (3100 m)
    setHour({ freezingLevelM: 2900 });
    expect(outlook.twoHourOutlook().alertKind).toBe('freezing');

    // Mud via soil moisture >= 0.35 even with 0 mm rain
    setHour({ soilMoisture: 0.4, precipitationMm: 0, weatherCode: 0 });
    expect(outlook.twoHourOutlook().alertKind).toBe('mud');

    // Wind gusts >= 50 km/h on paved road
    surfaceSig.set({ roadClass: 'primary', surface: 'asphalt', tracktype: 'grade1' });
    setHour({ windGustsKmh: 55 });
    expect(outlook.twoHourOutlook().alertKind).toBe('wind_gusts');

    // Heat / UV advisory
    setHour({ apparentTempC: 37, uvIndex: 6 });
    expect(outlook.twoHourOutlook().alertKind).toBe('heat_uv');

    setHour({ apparentTempC: 24, uvIndex: 10 });
    expect(outlook.twoHourOutlook().alertKind).toBe('heat_uv');
  });

  it('should register and unregister weatherPhysicsLookup on EtaPhysicsService', () => {
    let registeredFn: ((routeKm: number, etaSeconds: number, bearingDeg: number) => any) | null =
      null;
    const registerWeatherLookup = vi.fn((fn: any) => {
      registeredFn = fn;
    });

    TestBed.configureTestingModule({
      providers: [
        WeatherService,
        { provide: NetworkStatusService, useValue: { isOnline: signal(false) } },
        {
          provide: RouteDataService,
          useValue: {
            activeRouteId: signal(null),
            trackPoints: signal([]),
            totalDistanceKm: 10,
            climbs: signal([]),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            currentLocationMile: signal(0),
            avgSpeedMph: signal(10),
            paceMode: signal('power'),
            riderPowerWatts: signal(150),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            cacheVersion: signal(0),
            calculateEtaSeconds: () => 0,
            getSurfaceAtKm: () => ({ roadClass: '', surface: '', tracktype: '' }),
            registerWeatherLookup,
          },
        },
        { provide: WeatherApiClientService, useValue: { fetchPointsBatch: vi.fn() } },
        {
          provide: WeatherCacheService,
          useValue: {
            lastUpdated: signal(null),
            minutesUntilNextAllowedRefresh: signal(0),
            isStale: signal(false),
            isThrottled: () => true,
            loadCachedWeather: () => null,
            saveCachedWeather: vi.fn(),
          },
        },
        ClimbWeatherService,
        TrailWeatherOutlookService,
      ],
    });

    const weather = TestBed.inject(WeatherService);
    expect(registerWeatherLookup).toHaveBeenCalledTimes(1);
    expect(typeof registeredFn).toBe('function');

    // Returns null when no weather loaded
    expect(registeredFn!(0, 0, 90)).toBeNull();

    weather.segmentForecasts.set([
      {
        km: 0,
        mile: 0,
        label: 'Now',
        lat: 45,
        lon: -110,
        elevationM: 1500,
        current: {
          time: new Date().toISOString(),
          tempC: 30,
          tempF: 86,
          precipitationMm: 1.5,
          precipitationInches: 0.06,
          windSpeedKmh: 36,
          windSpeedMph: 22.4,
          windDirectionDeg: 90,
          windCardinal: 'E',
          weatherCode: 61,
          weatherDescription: 'Slight rain',
          weatherIcon: '🌦️',
          soilMoisture: 0.38,
          apparentTempC: 33,
        },
        hourly24h: [],
      },
    ]);

    const phys = registeredFn!(0, 0, 90);
    expect(phys.headwindMs).toBeCloseTo(10, 1);
    expect(phys.rainMmH).toBe(1.5);
    expect(phys.soilMoisture).toBe(0.38);
    expect(phys.apparentTempC).toBe(33);

    weather.ngOnDestroy();
    expect(registerWeatherLookup).toHaveBeenLastCalledWith(null);
  });
});
