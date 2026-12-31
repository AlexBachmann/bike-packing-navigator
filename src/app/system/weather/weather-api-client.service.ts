import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  DailySunTimes,
  WeatherHourPoint,
  WeatherCurrentConditions,
  WeatherSegment,
  RawClimbPointForecast,
  interpretWmoWeatherCode,
  degreesToCardinal
} from '../../data/models/weather.model';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';

export const WEATHER_SEGMENT_STEP_KM = 50;
export const OPEN_METEO_MAX_BATCH_COORDINATES = 50;
const ENVIRONMENTAL_LAPSE_RATE_C_PER_M = -0.0065;

export interface OpenMeteoHourlyResponse {
  time: (number | string)[];
  temperature_2m: number[];
  precipitation: number[];
  wind_speed_10m: number[];
  wind_direction_10m: number[];
  weather_code: number[];
  wind_gusts_10m?: number[];
  apparent_temperature?: number[];
  relative_humidity_2m?: number[];
  precipitation_probability?: number[];
  soil_moisture_0_to_7cm?: number[];
  freezing_level_height?: number[];
  snowfall?: number[];
  uv_index?: number[];
  visibility?: number[];
}

export interface OpenMeteoDailyResponse {
  time: (number | string)[];
  sunrise?: (number | string)[];
  sunset?: (number | string)[];
}

export interface OpenMeteoPointResponse {
  latitude: number;
  longitude: number;
  elevation: number;
  utc_offset_seconds: number;
  hourly: OpenMeteoHourlyResponse;
  daily?: OpenMeteoDailyResponse;
}

@Injectable({
  providedIn: 'root'
})
export class WeatherApiClientService {
  private readonly http = inject(HttpClient);

  async fetchPointsBatch(
    coords: { lat: number; lon: number }[],
    chunkSize = OPEN_METEO_MAX_BATCH_COORDINATES
  ): Promise<OpenMeteoPointResponse[]> {
    if (coords.length === 0) return [];

    const chunks: { lat: number; lon: number }[][] = [];
    for (let i = 0; i < coords.length; i += chunkSize) {
      chunks.push(coords.slice(i, i + chunkSize));
    }

    const hourlyVars = [
      'temperature_2m',
      'precipitation',
      'wind_speed_10m',
      'wind_direction_10m',
      'weather_code',
      'wind_gusts_10m',
      'apparent_temperature',
      'relative_humidity_2m',
      'precipitation_probability',
      'soil_moisture_0_to_7cm',
      'freezing_level_height',
      'snowfall',
      'uv_index',
      'visibility'
    ].join(',');

    const chunkPromises = chunks.map(async (chunk) => {
      const lats = chunk.map((c) => c.lat.toFixed(4)).join(',');
      const lons = chunk.map((c) => c.lon.toFixed(4)).join(',');
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&hourly=${hourlyVars}&daily=sunrise,sunset&past_days=2&forecast_days=7&timeformat=unixtime&timezone=auto`;
      const res = await firstValueFrom(
        this.http.get<OpenMeteoPointResponse | OpenMeteoPointResponse[]>(url)
      );
      return Array.isArray(res) ? res : [res];
    });

    const results = await Promise.all(chunkPromises);
    return results.flat();
  }

  parseSegmentForecast(
    km: number,
    coord: { lat: number; lon: number; ele: number },
    res: OpenMeteoPointResponse,
    isCurrentLocation: boolean,
    currentLocationMile = 0
  ): WeatherSegment {
    const hourly = res.hourly;
    const nowUnixSec = Math.floor(Date.now() / 1000);

    // Apply standard environmental lapse rate (-0.0065 °C/m) when grid elevation differs from track elevation.
    const hasValidGridEle =
      typeof res.elevation === 'number' && Number.isFinite(res.elevation) && res.elevation > 0;
    const tempAdjustC =
      hasValidGridEle && Number.isFinite(coord.ele)
        ? ENVIRONMENTAL_LAPSE_RATE_C_PER_M * (coord.ele - res.elevation)
        : 0;

    let startIdx = 0;
    if (hourly && hourly.time && hourly.time.length > 0) {
      if (typeof hourly.time[0] === 'number') {
        let bestDiff = Infinity;
        for (let i = 0; i < hourly.time.length; i++) {
          const diff = Math.abs((hourly.time[i] as number) - nowUnixSec);
          if (diff < bestDiff) {
            bestDiff = diff;
            startIdx = i;
          }
        }
      } else {
        const nowIsoHour = new Date().toISOString().slice(0, 13);
        const foundIdx = (hourly.time as string[]).findIndex((t) => t.startsWith(nowIsoHour));
        if (foundIdx >= 0) startIdx = foundIdx;
      }
    }

    const totalAvailable = Math.max(0, (hourly?.time?.length || 0) - startIdx);
    const count7d = Math.min(168, totalAvailable);
    const hourlyPast48h: WeatherHourPoint[] = [];
    const hourly7d: WeatherHourPoint[] = [];

    const past48Start = Math.max(0, startIdx - 48);
    for (let idx = past48Start; idx < startIdx; idx++) {
      hourlyPast48h.push(this.buildHourPoint(hourly, idx, tempAdjustC));
    }
    const hourlyPast24h = hourlyPast48h.slice(-24);

    for (let i = 0; i < count7d; i++) {
      hourly7d.push(this.buildHourPoint(hourly, startIdx + i, tempAdjustC));
    }

    const hourly24h = hourly7d.slice(0, 24);
    const currentPoint = hourly24h[0] || {
      time: new Date().toISOString(),
      tempC: 15,
      tempF: 59,
      precipitationMm: 0,
      precipitationInches: 0,
      windSpeedKmh: 10,
      windSpeedMph: 6.2,
      windDirectionDeg: 0,
      windCardinal: 'N',
      weatherCode: 0,
      weatherDescription: 'Clear',
      weatherIcon: '☀️'
    };

    const currentConditions: WeatherCurrentConditions = { ...currentPoint };
    const dailySun = this.parseDailySun(res.daily);
    const mile = Math.round(km * MILES_PER_KM * 10) / 10;
    const label = isCurrentLocation
      ? `Current Location (KM ${km.toFixed(1)})`
      : `+${Math.round(km - (currentLocationMile || 0) * KM_PER_MILE)} km (KM ${km.toFixed(0)})`;

    return {
      km: Math.round(km * 10) / 10,
      mile,
      label,
      lat: coord.lat,
      lon: coord.lon,
      elevationM: coord.ele,
      current: currentConditions,
      ...(hourlyPast24h.length > 0 ? { hourlyPast24h } : {}),
      ...(hourlyPast48h.length > 0 ? { hourlyPast48h } : {}),
      hourly24h,
      hourly7d,
      ...(dailySun.length > 0 ? { dailySun } : {})
    };
  }

  private buildHourPoint(
    hourly: OpenMeteoHourlyResponse,
    idx: number,
    tempAdjustC: number
  ): WeatherHourPoint {
    const rawTime = hourly.time[idx];
    const timeStr = typeof rawTime === 'number'
      ? new Date(rawTime * 1000).toISOString()
      : rawTime;

    const rawTempC = hourly.temperature_2m[idx];
    const tempC = Math.round((rawTempC + tempAdjustC) * 10) / 10;
    const tempF = Math.round((tempC * 9) / 5 + 32);
    const precipitationMm = hourly.precipitation[idx];
    const precipitationInches = Math.round((precipitationMm / 25.4) * 100) / 100;
    const windSpeedKmh = hourly.wind_speed_10m[idx];
    const windSpeedMph = Math.round(windSpeedKmh * MILES_PER_KM * 10) / 10;
    const windDirectionDeg = hourly.wind_direction_10m[idx];
    const windCardinal = degreesToCardinal(windDirectionDeg);
    const weatherCode = hourly.weather_code[idx];
    const { description, icon } = interpretWmoWeatherCode(weatherCode);

    const rawApparent = hourly.apparent_temperature?.[idx];
    const apparentTempC =
      typeof rawApparent === 'number' && Number.isFinite(rawApparent)
        ? Math.round((rawApparent + tempAdjustC) * 10) / 10
        : undefined;
    const apparentTempF =
      apparentTempC !== undefined ? Math.round((apparentTempC * 9) / 5 + 32) : undefined;

    return {
      time: timeStr,
      tempC,
      tempF,
      precipitationMm,
      precipitationInches,
      windSpeedKmh,
      windSpeedMph,
      windDirectionDeg,
      windCardinal,
      weatherCode,
      weatherDescription: description,
      weatherIcon: icon,
      windGustsKmh: hourly.wind_gusts_10m?.[idx],
      apparentTempC,
      apparentTempF,
      relativeHumidity: hourly.relative_humidity_2m?.[idx],
      precipProbability: hourly.precipitation_probability?.[idx],
      soilMoisture: hourly.soil_moisture_0_to_7cm?.[idx],
      freezingLevelM: hourly.freezing_level_height?.[idx],
      snowfallCm: hourly.snowfall?.[idx],
      uvIndex: hourly.uv_index?.[idx],
      visibilityM: hourly.visibility?.[idx]
    };
  }

  parseRawClimbPointForecast(
    pt: { climbKm: number; routeKm: number; routeMile: number; lat: number; lon: number; elevationM: number },
    res: OpenMeteoPointResponse
  ): RawClimbPointForecast {
    const hasValidGridEle =
      typeof res.elevation === 'number' && Number.isFinite(res.elevation) && res.elevation > 0;
    const tempAdjustC =
      hasValidGridEle && Number.isFinite(pt.elevationM)
        ? ENVIRONMENTAL_LAPSE_RATE_C_PER_M * (pt.elevationM - res.elevation)
        : 0;

    return {
      climbKm: pt.climbKm,
      routeKm: pt.routeKm,
      routeMile: pt.routeMile,
      lat: pt.lat,
      lon: pt.lon,
      elevationM: pt.elevationM,
      hourly: {
        time: res.hourly.time as number[],
        weather_code: res.hourly.weather_code,
        temperature_2m: res.hourly.temperature_2m.map((t) => Math.round((t + tempAdjustC) * 10) / 10),
        precipitation: res.hourly.precipitation,
        wind_speed_10m: res.hourly.wind_speed_10m,
        wind_direction_10m: res.hourly.wind_direction_10m
      }
    };
  }

  private parseDailySun(daily?: OpenMeteoDailyResponse): DailySunTimes[] {
    if (!daily || !Array.isArray(daily.time) || daily.time.length === 0) {
      return [];
    }
    const formatValue = (val: number | string | undefined): string => {
      if (val === undefined || val === null) return '';
      return typeof val === 'number' ? new Date(val * 1000).toISOString() : String(val);
    };

    const result: DailySunTimes[] = [];
    for (let i = 0; i < daily.time.length; i++) {
      const dateStr = formatValue(daily.time[i]).slice(0, 10);
      const sunrise = formatValue(daily.sunrise?.[i]);
      const sunset = formatValue(daily.sunset?.[i]);
      if (sunrise || sunset) {
        result.push({ date: dateStr, sunrise, sunset });
      }
    }
    return result;
  }
}
