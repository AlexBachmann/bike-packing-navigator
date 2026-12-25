import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { WeatherForecastComponent } from './weather-forecast.component';

describe('Presentation WeatherForecastComponent', () => {
  it('should render empty state and emit close when close button clicked', () => {
    TestBed.configureTestingModule({ imports: [WeatherForecastComponent] });
    const fixture: ComponentFixture<WeatherForecastComponent> = TestBed.createComponent(
      WeatherForecastComponent,
    );
    fixture.detectChanges();

    const closeSpy = vi.fn();
    fixture.componentInstance.close.subscribe(closeSpy);

    const closeBtn = fixture.nativeElement.querySelector(
      'button[aria-label="Close weather modal"]',
    ) as HTMLButtonElement;
    expect(closeBtn).toBeTruthy();
    closeBtn.click();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('should render expanded metrics, sun times, lapse-rate note, and toggle 7-day forecast view', () => {
    TestBed.configureTestingModule({ imports: [WeatherForecastComponent] });
    const fixture: ComponentFixture<WeatherForecastComponent> = TestBed.createComponent(
      WeatherForecastComponent,
    );
    const comp = fixture.componentInstance;
    // Flush WeatherService constructor effect before populating forecast state
    fixture.detectChanges();

    comp.vm.weatherService.segmentForecasts.set([
      {
        km: 0,
        mile: 0,
        label: 'Start',
        lat: 45,
        lon: -110,
        elevationM: 2200,
        current: {
          time: '2026-06-21T12:00',
          tempC: 20,
          tempF: 68,
          precipitationMm: 0.5,
          precipitationInches: 0.02,
          windSpeedKmh: 15,
          windSpeedMph: 9,
          windDirectionDeg: 270,
          windCardinal: 'W',
          weatherCode: 61,
          weatherDescription: 'Slight rain',
          weatherIcon: '🌦️',
          windGustsKmh: 45,
          apparentTempC: 18,
          relativeHumidity: 70,
          precipProbability: 80,
          soilMoisture: 0.4,
          freezingLevelM: 3100,
          uvIndex: 6,
        },
        hourly24h: [],
        hourly7d: [
          {
            time: '2026-06-21T12:00',
            tempC: 20,
            tempF: 68,
            precipitationMm: 1,
            precipitationInches: 0.04,
            windSpeedKmh: 15,
            windSpeedMph: 9,
            windDirectionDeg: 270,
            windCardinal: 'W',
            weatherCode: 61,
            weatherDescription: 'Slight rain',
            weatherIcon: '🌦️',
          },
        ],
      },
    ]);
    fixture.detectChanges();

    const metrics = fixture.nativeElement.querySelector('[data-testid="expanded-weather-metrics"]')?.textContent || '';
    expect(metrics).toContain('Clay mud risk');
    expect(metrics).toContain('3100 m');
    expect(metrics).toContain('80%');
    expect(fixture.nativeElement.querySelector('[data-testid="lapse-rate-note"]')).toBeTruthy();

    comp.vm.setForecastRange('7d');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="forecast-7d-view"]')).toBeTruthy();
  });
});
