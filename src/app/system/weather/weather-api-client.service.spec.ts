import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { WeatherApiClientService } from './weather-api-client.service';

describe('system WeatherApiClientService', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('requests 7-day expanded Open-Meteo parameters including daily sunrise/sunset', async () => {
    const client = TestBed.inject(WeatherApiClientService);
    const promise = client.fetchPointsBatch([{ lat: 40.0, lon: -105.0 }]);

    const req = httpMock.expectOne((r) => r.url.includes('api.open-meteo.com'));
    expect(req.request.url).toContain('forecast_days=7');
    expect(req.request.url).toContain('wind_gusts_10m');
    expect(req.request.url).toContain('soil_moisture_0_to_7cm');
    expect(req.request.url).toContain('freezing_level_height');
    expect(req.request.url).toContain('daily=sunrise,sunset');
    req.flush({
      latitude: 40.0,
      longitude: -105.0,
      elevation: 2000,
      utc_offset_seconds: 0,
      hourly: { time: [], temperature_2m: [], precipitation: [], wind_speed_10m: [], wind_direction_10m: [], weather_code: [] }
    });

    const out = await promise;
    expect(out.length).toBe(1);
  });

  it('applies environmental lapse rate and parses hourly7d/hourly24h/dailySun', () => {
    const client = TestBed.inject(WeatherApiClientService);
    const nowUnix = Math.floor(Date.now() / 1000);
    const times = Array.from({ length: 48 }, (_, i) => nowUnix + i * 3600);

    const seg = client.parseSegmentForecast(
      10,
      { lat: 40.0, lon: -105.0, ele: 3000 }, // 1000m higher than grid cell (2000m) -> -6.5 °C
      {
        latitude: 40.0,
        longitude: -105.0,
        elevation: 2000,
        utc_offset_seconds: 0,
        hourly: {
          time: times,
          temperature_2m: times.map(() => 20),
          apparent_temperature: times.map(() => 18),
          precipitation: times.map(() => 0.5),
          wind_speed_10m: times.map(() => 15),
          wind_direction_10m: times.map(() => 270),
          weather_code: times.map(() => 3),
          wind_gusts_10m: times.map(() => 35),
          relative_humidity_2m: times.map(() => 55),
          precipitation_probability: times.map(() => 40),
          soil_moisture_0_to_7cm: times.map(() => 0.32),
          freezing_level_height: times.map(() => 2800),
          snowfall: times.map(() => 0),
          uv_index: times.map(() => 7),
          visibility: times.map(() => 10000)
        },
        daily: {
          time: [nowUnix],
          sunrise: [nowUnix - 3600],
          sunset: [nowUnix + 36000]
        }
      },
      true
    );

    expect(seg.current.tempC).toBeCloseTo(13.5, 1);
    expect(seg.current.apparentTempC).toBeCloseTo(11.5, 1);
    expect(seg.current.windGustsKmh).toBe(35);
    expect(seg.current.soilMoisture).toBe(0.32);
    expect(seg.hourly24h.length).toBe(24);
    expect(seg.hourly7d?.length).toBe(48);
    expect(seg.dailySun?.length).toBe(1);
  });
});
