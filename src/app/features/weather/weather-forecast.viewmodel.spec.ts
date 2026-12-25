import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';
import { WEATHER_STALE_TICK_MS, WeatherForecastViewModel } from './weather-forecast.viewmodel';

describe('WeatherForecastViewModel', () => {
  let segmentsSig: ReturnType<typeof signal<any[]>>;

  beforeEach(() => {
    vi.useFakeTimers();
    segmentsSig = signal<any[]>([]);
    TestBed.configureTestingModule({
      providers: [
        WeatherForecastViewModel,
        {
          provide: WeatherService,
          useValue: {
            currentWeather: signal(null),
            segmentForecasts: segmentsSig,
            twoHourOutlook: signal({
              alertKind: 'normal',
              icon: '☀️',
              badgeText: 'Benign',
              title: 'Clear',
              summary: 'Clear',
              detailMessage: 'None',
              advice: 'Enjoy',
            }),
            isLoading: signal(false),
            error: signal(null),
            lastUpdated: signal(Date.now()),
            isStale: signal(false),
            minutesUntilNextAllowedRefresh: signal(0),
            refreshWeather: vi.fn().mockResolvedValue(true),
            getDailySunForKm: () => ({
              date: '2026-06-21',
              sunrise: '2026-06-21T05:45',
              sunset: '2026-06-21T21:10',
            }),
          },
        },
        {
          provide: SettingsService,
          useValue: { distanceUnit: signal('km') },
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should update relative timestamp on 30s tick and clean up timer on destroy', () => {
    const vm = TestBed.inject(WeatherForecastViewModel);
    expect(vm.lastUpdatedFormatted()).toBe('Just now');

    vi.advanceTimersByTime(WEATHER_STALE_TICK_MS * 2);
    expect(vm.lastUpdatedFormatted()).toBe('1m ago');

    const beforeDestroy = vm.nowTick();
    vm.destroy();
    vi.advanceTimersByTime(WEATHER_STALE_TICK_MS * 4);
    expect(vm.nowTick()).toBe(beforeDestroy);
  });

  it('should aggregate 7-day daily summaries, daily sun, and lapse-rate note', () => {
    segmentsSig.set([
      {
        km: 10,
        mile: 6.2,
        label: 'Now',
        lat: 45,
        lon: -110,
        elevationM: 2100,
        current: {
          time: '2026-06-21T12:00',
          tempC: 15,
          tempF: 59,
          precipitationMm: 0,
          precipitationInches: 0,
          windSpeedKmh: 12,
          windSpeedMph: 7.5,
          windDirectionDeg: 180,
          windCardinal: 'S',
          weatherCode: 0,
          weatherDescription: 'Clear',
          weatherIcon: '☀️',
        },
        hourly24h: [],
        hourly7d: [
          {
            time: '2026-06-21T06:00',
            tempC: 8,
            tempF: 46,
            precipitationMm: 1.0,
            precipitationInches: 0.04,
            windSpeedKmh: 10,
            windSpeedMph: 6,
            windDirectionDeg: 180,
            windCardinal: 'S',
            weatherCode: 1,
            weatherDescription: 'Mainly clear',
            weatherIcon: '🌤️',
            windGustsKmh: 28,
          },
          {
            time: '2026-06-21T14:00',
            tempC: 22,
            tempF: 72,
            precipitationMm: 0.5,
            precipitationInches: 0.02,
            windSpeedKmh: 18,
            windSpeedMph: 11,
            windDirectionDeg: 270,
            windCardinal: 'W',
            weatherCode: 2,
            weatherDescription: 'Partly cloudy',
            weatherIcon: '⛅',
            windGustsKmh: 36,
          },
        ],
      },
    ]);

    const vm = TestBed.inject(WeatherForecastViewModel);
    expect(vm.hasLapseRateNote()).toBe(true);
    expect(vm.activeDailySun()?.sunrise).toBe('2026-06-21T05:45');

    vm.setForecastRange('7d');
    expect(vm.forecastRange()).toBe('7d');
    const days = vm.dailySummaries7d();
    expect(days.length).toBe(1);
    expect(days[0].minTempC).toBe(8);
    expect(days[0].maxTempC).toBe(22);
    expect(days[0].totalPrecipMm).toBe(1.5);
    expect(days[0].maxGustKmh).toBe(36);
    expect(days[0].sunrise).toBe('05:45');
  });
});
