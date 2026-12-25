import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';
import { WEATHER_STALE_TICK_MS, WeatherForecastViewModel } from './weather-forecast.viewmodel';

describe('WeatherForecastViewModel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        WeatherForecastViewModel,
        {
          provide: WeatherService,
          useValue: {
            currentWeather: signal(null),
            segmentForecasts: signal([]),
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
});
