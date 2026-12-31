import { Injectable, Signal, WritableSignal, computed, inject, signal } from '@angular/core';
import {
  calculateBearing,
  calculateRelativeWind,
  getCoordinateAtKm,
} from '../../data/math/geo-math';
import { computeEffectiveMudSoilMoisture } from '../../data/math/physics-constants';
import { computeSolarTimes } from '../../data/math/solar-math';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import {
  DailySunTimes,
  TwoHourWeatherOutlook,
  WeatherCurrentConditions,
  WeatherHourPoint,
  WeatherSegment,
  degreesToCardinal,
  isMudSusceptibleSurface,
  isRainWeatherCode,
  isThunderstormWeatherCode,
} from '../../data/models/weather.model';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { ClimbWeatherService } from './climb-weather.service';

export interface WeatherConditionsSnapshot {
  weatherCode: number;
  tempC: number;
  precipitationMm: number;
  windSpeedKmh: number;
  windDirectionDeg: number;
  windGustsKmh?: number;
  apparentTempC?: number;
  relativeHumidity?: number;
  precipProbability?: number;
  soilMoisture?: number;
  freezingLevelM?: number;
  snowfallCm?: number;
  uvIndex?: number;
  visibilityM?: number;
}

function formatHourClock(hour: number): string {
  const clamped = ((hour % 24) + 24) % 24;
  const h = Math.floor(clamped);
  const m = Math.round((clamped - h) * 60);
  const adjH = m === 60 ? (h + 1) % 24 : h;
  const adjM = m === 60 ? 0 : m;
  return `${adjH.toString().padStart(2, '0')}:${adjM.toString().padStart(2, '0')}`;
}

@Injectable({
  providedIn: 'root',
})
export class TrailWeatherOutlookService {
  private readonly routeData = inject(RouteDataService);
  private readonly settings = inject(SettingsService);
  private readonly etaPhysics = inject(EtaPhysicsService);
  private readonly climbWeather = inject(ClimbWeatherService);

  readonly currentWeather: WritableSignal<WeatherCurrentConditions | null> =
    signal<WeatherCurrentConditions | null>(null);
  readonly segmentForecasts: WritableSignal<WeatherSegment[]> = signal<WeatherSegment[]>([]);

  /**
   * Returns expanded weather conditions at a given route kilometer and unix timestamp.
   * Uses `hourly7d` when available (covering beyond 24h), falling back to `hourly24h`.
   */
  getConditionsAtKmAndTimestamp(
    routeKm: number,
    arrivalUnix: number,
  ): WeatherConditionsSnapshot {
    const climbWeather = this.climbWeather.getClimbWeatherAtKmAndTimestamp(routeKm, arrivalUnix);
    if (climbWeather) {
      return climbWeather;
    }

    const bestSeg = this.findNearestSegment(routeKm);
    if (bestSeg) {
      const forwardSeries: WeatherHourPoint[] =
        bestSeg.hourly7d && bestSeg.hourly7d.length > 0
          ? bestSeg.hourly7d
          : bestSeg.hourly24h || [];
      const pastSeries: WeatherHourPoint[] =
        bestSeg.hourlyPast48h && bestSeg.hourlyPast48h.length > 0
          ? bestSeg.hourlyPast48h
          : bestSeg.hourlyPast24h || [];
      const firstForwardUnix =
        forwardSeries.length > 0 ? new Date(forwardSeries[0].time).getTime() / 1000 : Infinity;
      const fullSeries: WeatherHourPoint[] =
        pastSeries.length > 0 ? [...pastSeries, ...forwardSeries] : forwardSeries;
      const series: WeatherHourPoint[] =
        pastSeries.length > 0 && arrivalUnix < firstForwardUnix ? fullSeries : forwardSeries;

      if (series.length > 0) {
        let bestHourPt = series[0];
        let bestHourDiff = Infinity;
        for (const hp of series) {
          const hpTime = new Date(hp.time).getTime() / 1000;
          if (!Number.isFinite(hpTime)) continue;
          const diff = Math.abs(hpTime - arrivalUnix);
          if (diff < bestHourDiff) {
            bestHourDiff = diff;
            bestHourPt = hp;
          }
        }

        const pastPrecip: Array<{ hoursAgo: number; rainMm: number }> = [];
        for (const hp of fullSeries) {
          if (!Number.isFinite(hp.precipitationMm) || hp.precipitationMm <= 0) continue;
          const hpTime = new Date(hp.time).getTime() / 1000;
          if (!Number.isFinite(hpTime)) continue;
          const deltaHours = (arrivalUnix - hpTime) / 3600;
          if (deltaHours > 0 && deltaHours <= 48) {
            pastPrecip.push({ hoursAgo: deltaHours, rainMm: hp.precipitationMm });
          }
        }

        const effectiveSoilMoisture =
          pastPrecip.length > 0
            ? computeEffectiveMudSoilMoisture(
                bestHourPt.precipitationMm,
                bestHourPt.soilMoisture,
                pastPrecip,
                bestHourPt.tempC
              )
            : bestHourPt.soilMoisture;

        return {
          weatherCode: bestHourPt.weatherCode,
          tempC: bestHourPt.tempC,
          precipitationMm: bestHourPt.precipitationMm,
          windSpeedKmh: bestHourPt.windSpeedKmh,
          windDirectionDeg: bestHourPt.windDirectionDeg,
          windGustsKmh: bestHourPt.windGustsKmh,
          apparentTempC: bestHourPt.apparentTempC,
          relativeHumidity: bestHourPt.relativeHumidity,
          precipProbability: bestHourPt.precipProbability,
          soilMoisture: effectiveSoilMoisture,
          freezingLevelM: bestHourPt.freezingLevelM,
          snowfallCm: bestHourPt.snowfallCm,
          uvIndex: bestHourPt.uvIndex,
          visibilityM: bestHourPt.visibilityM,
        };
      }

      return {
        weatherCode: bestSeg.current.weatherCode,
        tempC: bestSeg.current.tempC,
        precipitationMm: bestSeg.current.precipitationMm,
        windSpeedKmh: bestSeg.current.windSpeedKmh,
        windDirectionDeg: bestSeg.current.windDirectionDeg,
        windGustsKmh: bestSeg.current.windGustsKmh,
        apparentTempC: bestSeg.current.apparentTempC,
        relativeHumidity: bestSeg.current.relativeHumidity,
        precipProbability: bestSeg.current.precipProbability,
        soilMoisture: bestSeg.current.soilMoisture,
        freezingLevelM: bestSeg.current.freezingLevelM,
        snowfallCm: bestSeg.current.snowfallCm,
        uvIndex: bestSeg.current.uvIndex,
        visibilityM: bestSeg.current.visibilityM,
      };
    }

    const curr = this.currentWeather();
    return {
      weatherCode: curr ? curr.weatherCode : 0,
      tempC: curr ? curr.tempC : 15,
      precipitationMm: curr ? curr.precipitationMm : 0,
      windSpeedKmh: curr ? curr.windSpeedKmh : 5,
      windDirectionDeg: curr ? curr.windDirectionDeg : 0,
      windGustsKmh: curr?.windGustsKmh,
      apparentTempC: curr?.apparentTempC,
      relativeHumidity: curr?.relativeHumidity,
      precipProbability: curr?.precipProbability,
      soilMoisture: curr?.soilMoisture,
      freezingLevelM: curr?.freezingLevelM,
      snowfallCm: curr?.snowfallCm,
      uvIndex: curr?.uvIndex,
      visibilityM: curr?.visibilityM,
    };
  }

  getWeatherAtKmAndTimestamp(
    routeKm: number,
    arrivalUnix: number,
  ): {
    weatherCode: number;
    tempC: number;
    precipitationMm: number;
    windSpeedKmh: number;
    windDirectionDeg: number;
  } {
    const full = this.getConditionsAtKmAndTimestamp(routeKm, arrivalUnix);
    return {
      weatherCode: full.weatherCode,
      tempC: full.tempC,
      precipitationMm: full.precipitationMm,
      windSpeedKmh: full.windSpeedKmh,
      windDirectionDeg: full.windDirectionDeg,
    };
  }

  /**
   * Returns daily sunrise/sunset for `routeKm` & `date` from Open-Meteo `dailySun`,
   * falling back cleanly to offline NOAA solar ephemeris (`computeSolarTimes`).
   */
  getDailySunForKm(routeKm: number, date: Date = new Date()): DailySunTimes | null {
    const targetIsoDate = date.toISOString().slice(0, 10);
    const seg = this.findNearestSegment(routeKm);

    if (seg?.dailySun && seg.dailySun.length > 0) {
      const exact = seg.dailySun.find((d) => d.date === targetIsoDate);
      if (exact) {
        return exact;
      }
      return seg.dailySun[0];
    }

    const trackPts =
      typeof this.routeData.trackPoints === 'function' ? this.routeData.trackPoints() : [];
    const coord = seg
      ? { lat: seg.lat, lon: seg.lon }
      : trackPts.length > 0
        ? getCoordinateAtKm(routeKm, trackPts)
        : null;

    if (!coord || (!coord.lat && !coord.lon)) {
      return null;
    }

    const solar = computeSolarTimes(coord.lat, coord.lon, date);
    if (solar.sunriseHour === null || solar.sunsetHour === null) {
      return null;
    }

    return {
      date: targetIsoDate,
      sunrise: `${targetIsoDate}T${formatHourClock(solar.sunriseHour)}`,
      sunset: `${targetIsoDate}T${formatHourClock(solar.sunsetHour)}`,
    };
  }

  formatEtaMinutes(mins: number): string {
    if (mins <= 2) return 'Now';
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }

  readonly twoHourOutlook: Signal<TwoHourWeatherOutlook> = computed<TwoHourWeatherOutlook>(() => {
    const currentMile = this.settings.currentLocationMile() ?? 0;
    const currentKm = currentMile * KM_PER_MILE;
    this.settings.paceMode();
    this.settings.riderPowerWatts();
    if (typeof (this.settings as { effectivePowerWatts?: () => number }).effectivePowerWatts === 'function') {
      (this.settings as { effectivePowerWatts: () => number }).effectivePowerWatts();
    }
    this.settings.avgSpeedMph();
    if (typeof this.etaPhysics.cacheVersion === 'function') {
      this.etaPhysics.cacheVersion();
    }
    const trackPts =
      typeof this.routeData.trackPoints === 'function' ? this.routeData.trackPoints() : [];
    const curr = this.currentWeather();
    const segments = this.segmentForecasts();
    const rawClimbs =
      typeof this.climbWeather?.rawClimbData === 'function' ? this.climbWeather.rawClimbData() : [];

    if (!curr && segments.length === 0 && (!rawClimbs || rawClimbs.length === 0)) {
      return {
        alertKind: 'normal',
        icon: '☀️',
        badgeText: 'Normal',
        title: 'Normal Conditions',
        summary: 'Weather data not yet loaded',
        detailMessage: 'Connect to cellular service to update trail forecasts.',
        advice: 'Ride safely and monitor changing mountain weather.',
      };
    }

    const nowMs = Date.now();
    const totalRouteKm =
      typeof this.routeData.totalKmSignal === 'function'
        ? this.routeData.totalKmSignal()
        : this.routeData.totalDistanceKm ||
          this.routeData.totalDistanceMiles * KM_PER_MILE ||
          4000;

    const pointsToCheck: Array<{
      routeKm: number;
      routeMile: number;
      elevationM: number;
      etaSeconds: number;
      surface: { roadClass: string; surface: string; tracktype: string };
      travelBearing: number;
      weather: WeatherConditionsSnapshot;
    }> = [];

    for (let offsetKm = 0; offsetKm <= 75; offsetKm += 1.0) {
      const routeKm = currentKm + offsetKm;
      if (totalRouteKm > 0 && routeKm > totalRouteKm) break;
      const routeMile = routeKm * MILES_PER_KM;
      const etaSeconds =
        offsetKm === 0 ? 0 : this.etaPhysics.calculateEtaSeconds(currentMile, routeMile);
      if (offsetKm > 0 && etaSeconds > 7200) {
        break;
      }

      const arrivalUnix = Math.floor((nowMs + etaSeconds * 1000) / 1000);
      const surf = this.etaPhysics.getSurfaceAtKm(routeKm);
      const pCurr = getCoordinateAtKm(routeKm, trackPts);
      const travelBearing =
        totalRouteKm > 0 && routeKm + 0.3 > totalRouteKm
          ? (() => {
              const p1 = getCoordinateAtKm(Math.max(0, routeKm - 0.3), trackPts);
              return calculateBearing(p1.lat, p1.lon, pCurr.lat, pCurr.lon);
            })()
          : (() => {
              const p2 = getCoordinateAtKm(routeKm + 0.3, trackPts);
              return calculateBearing(pCurr.lat, pCurr.lon, p2.lat, p2.lon);
            })();
      const weather = this.getConditionsAtKmAndTimestamp(routeKm, arrivalUnix);

      pointsToCheck.push({
        routeKm,
        routeMile,
        elevationM: pCurr.ele,
        etaSeconds,
        surface: surf,
        travelBearing,
        weather,
      });
    }

    if (pointsToCheck.length === 0) {
      return {
        alertKind: 'normal',
        icon: curr ? curr.weatherIcon : '☀️',
        badgeText: 'Benign',
        title: 'Benign Trail Conditions',
        summary: curr ? `${curr.weatherDescription}, ${curr.tempC}°C` : 'Normal weather conditions',
        detailMessage:
          'No thunderstorms, heavy mud, or punishing headwinds expected over the next 2 hours.',
        advice: 'Enjoy the ride!',
      };
    }

    // 1. TIER 1: Thunderstorm
    const stormPt = pointsToCheck.find((p) => isThunderstormWeatherCode(p.weather.weatherCode));
    if (stormPt) {
      const etaMins = Math.round(stormPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      return {
        alertKind: 'thunderstorm',
        icon: '⛈️',
        badgeText: 'Thunderstorm',
        title: 'Thunderstorm Warning (Next 2h)',
        summary: `Thunderstorm forecast in ~${etaFormatted} at KM ${stormPt.routeKm.toFixed(1)}`,
        detailMessage: `Thunderstorm conditions forecast along your trail in approximately ${etaFormatted} around KM ${stormPt.routeKm.toFixed(1)}. High lightning hazard and sudden freezing rain.`,
        advice:
          'Avoid exposed peaks and ridgelines. Plan ascent timing carefully or seek shelter before entering open terrain.',
        locationKmRange: { startKm: stormPt.routeKm, endKm: stormPt.routeKm },
        etaSeconds: stormPt.etaSeconds,
        etaFormatted,
        metrics: {
          precipitationMm: stormPt.weather.precipitationMm,
          windSpeedKmh: stormPt.weather.windSpeedKmh,
        },
      };
    }

    // 2. TIER 2: Freezing / Snow Pass
    const freezePt = pointsToCheck.find(
      (p) =>
        (typeof p.weather.snowfallCm === 'number' && p.weather.snowfallCm > 0) ||
        (typeof p.weather.freezingLevelM === 'number' &&
          Number.isFinite(p.weather.freezingLevelM) &&
          p.elevationM > 0 &&
          p.weather.freezingLevelM <= p.elevationM),
    );
    if (freezePt) {
      const etaMins = Math.round(freezePt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      return {
        alertKind: 'freezing',
        icon: '❄️',
        badgeText: 'Freezing / Snow',
        title: 'Freezing Level / Snow Warning (Next 2h)',
        summary: `Sub-freezing or snow conditions in ~${etaFormatted} (KM ${freezePt.routeKm.toFixed(1)})`,
        detailMessage: `Trail reaches ${Math.round(freezePt.elevationM)} m near freezing level${freezePt.weather.freezingLevelM !== undefined ? ` (${Math.round(freezePt.weather.freezingLevelM)} m)` : ''}${freezePt.weather.snowfallCm ? ` with ${freezePt.weather.snowfallCm.toFixed(1)} cm/h snow` : ''}.`,
        advice:
          'Layer up before ascending, protect hands and feet from windchill, and watch for icy descents.',
        locationKmRange: { startKm: freezePt.routeKm, endKm: freezePt.routeKm },
        etaSeconds: freezePt.etaSeconds,
        etaFormatted,
        metrics: {
          precipitationMm: freezePt.weather.precipitationMm,
          windSpeedKmh: freezePt.weather.windSpeedKmh,
        },
      };
    }

    // 3. TIER 3: Heavy Mud Hazard (rain OR soil moisture >= 0.35 on clay/dirt)
    const mudPt = pointsToCheck.find((p) => {
      const isMudSurface = isMudSusceptibleSurface(p.surface.surface, p.surface.tracktype);
      const isWet =
        p.weather.precipitationMm >= 0.8 ||
        isRainWeatherCode(p.weather.weatherCode) ||
        (p.weather.soilMoisture ?? 0) >= 0.35;
      return isMudSurface && isWet;
    });
    if (mudPt) {
      const etaMins = Math.round(mudPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      const surfDesc = mudPt.surface.tracktype
        ? `${mudPt.surface.surface} (${mudPt.surface.tracktype})`
        : mudPt.surface.surface;
      const soilPct =
        typeof mudPt.weather.soilMoisture === 'number'
          ? ` / soil moisture ${Math.round(mudPt.weather.soilMoisture * 100)}%`
          : '';
      return {
        alertKind: 'mud',
        icon: '🚜',
        badgeText: 'Heavy Mud Risk',
        title: 'Heavy Mud Hazard (Next 2h)',
        summary: `Mud risk on ${mudPt.surface.surface} in ~${etaFormatted} (KM ${mudPt.routeKm.toFixed(1)})`,
        detailMessage: `Wet conditions (${mudPt.weather.precipitationMm.toFixed(1)} mm/h${soilPct}) forecast over mud-susceptible terrain (${surfDesc}) in approximately ${etaFormatted} at KM ${mudPt.routeKm.toFixed(1)}.`,
        advice:
          'Anticipate heavy tire packing and unavoidable hike-a-bike. Keep scrapers accessible or pause on firm gravel.',
        locationKmRange: { startKm: mudPt.routeKm, endKm: mudPt.routeKm },
        etaSeconds: mudPt.etaSeconds,
        etaFormatted,
        metrics: {
          precipitationMm: mudPt.weather.precipitationMm,
          surface: mudPt.surface.surface,
          tracktype: mudPt.surface.tracktype,
        },
      };
    }

    // 4. TIER 4: Dangerous Wind Gusts (>= 50 km/h)
    const gustPt = pointsToCheck.reduce<typeof pointsToCheck[number] | null>((worst, pt) => {
      const gusts = pt.weather.windGustsKmh ?? 0;
      if (gusts < 50) return worst;
      if (!worst || gusts > (worst.weather.windGustsKmh ?? 0)) return pt;
      return worst;
    }, null);
    if (gustPt) {
      const etaMins = Math.round(gustPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      const gusts = Math.round(gustPt.weather.windGustsKmh ?? 0);
      const cardinal = degreesToCardinal(gustPt.weather.windDirectionDeg);
      return {
        alertKind: 'wind_gusts',
        icon: '💨',
        badgeText: 'Strong Gusts',
        title: 'Dangerous Wind Gusts (Next 2h)',
        summary: `${gusts} km/h gusts from ${cardinal} in ~${etaFormatted}`,
        detailMessage: `Strong wind gusts up to ${gusts} km/h expected around KM ${gustPt.routeKm.toFixed(1)} in ~${etaFormatted}. High bike-handling risk on exposed ridges and fast descents.`,
        advice: 'Reduce descent speed on exposed sections and brace firmly for sudden crosswind gusts.',
        locationKmRange: { startKm: gustPt.routeKm, endKm: gustPt.routeKm },
        etaSeconds: gustPt.etaSeconds,
        etaFormatted,
        metrics: {
          windSpeedKmh: gustPt.weather.windSpeedKmh,
          windCardinal: cardinal,
        },
      };
    }

    // 5. TIER 5: Heavy Headwinds
    let worstHeadwindPt: (typeof pointsToCheck)[0] | null = null;
    let maxHeadwindKmh = 0;

    for (const p of pointsToCheck) {
      const rel = calculateRelativeWind(
        p.travelBearing,
        p.weather.windDirectionDeg,
        p.weather.windSpeedKmh,
      );
      if (rel.headwindKmh >= 20 && rel.headwindKmh > maxHeadwindKmh) {
        maxHeadwindKmh = rel.headwindKmh;
        worstHeadwindPt = p;
      }
    }

    if (worstHeadwindPt && maxHeadwindKmh >= 20) {
      const etaMins = Math.round(worstHeadwindPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      const cardinal = degreesToCardinal(worstHeadwindPt.weather.windDirectionDeg);
      return {
        alertKind: 'headwind',
        icon: '🌬️',
        badgeText: 'Heavy Headwind',
        title: 'Heavy Headwind Ahead (Next 2h)',
        summary: `${maxHeadwindKmh.toFixed(0)} km/h direct headwind in ~${etaFormatted}`,
        detailMessage: `Punishing headwind (${maxHeadwindKmh.toFixed(0)} km/h opposing vector from ${cardinal}) expected around KM ${worstHeadwindPt.routeKm.toFixed(1)} in ~${etaFormatted}. Pacing will drop by 30-50% with heavy aerodynamic resistance.`,
        advice:
          'Tuck into an aerodynamic position, pace your power output conservatively to avoid blowing up, and plan for longer travel times.',
        locationKmRange: { startKm: worstHeadwindPt.routeKm, endKm: worstHeadwindPt.routeKm },
        etaSeconds: worstHeadwindPt.etaSeconds,
        etaFormatted,
        metrics: {
          windSpeedKmh: worstHeadwindPt.weather.windSpeedKmh,
          headwindKmh: maxHeadwindKmh,
          windCardinal: cardinal,
        },
      };
    }

    // 6. TIER 6: Heat / Extreme UV
    const heatUvPt = pointsToCheck.find(
      (p) => (p.weather.apparentTempC ?? -999) >= 35 || (p.weather.uvIndex ?? 0) >= 9,
    );
    if (heatUvPt) {
      const etaMins = Math.round(heatUvPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      const isHeat = (heatUvPt.weather.apparentTempC ?? -999) >= 35;
      return {
        alertKind: 'heat_uv',
        icon: '🥵',
        badgeText: isHeat ? 'Heat Advisory' : 'Extreme UV',
        title: isHeat ? 'Heat Stress Advisory (Next 2h)' : 'Extreme UV Exposure (Next 2h)',
        summary: isHeat
          ? `Feels like ${Math.round(heatUvPt.weather.apparentTempC!)}°C in ~${etaFormatted}`
          : `UV Index ${Math.round(heatUvPt.weather.uvIndex!)} in ~${etaFormatted}`,
        detailMessage: isHeat
          ? `Apparent temperature near ${Math.round(heatUvPt.weather.apparentTempC!)}°C around KM ${heatUvPt.routeKm.toFixed(1)}. Increase fluid and sodium intake significantly.`
          : `Very high UV index (${Math.round(heatUvPt.weather.uvIndex!)}) along exposed terrain around KM ${heatUvPt.routeKm.toFixed(1)}.`,
        advice: 'Drink ahead of thirst, top up electrolytes, apply sunscreen, and seek midday shade when possible.',
        locationKmRange: { startKm: heatUvPt.routeKm, endKm: heatUvPt.routeKm },
        etaSeconds: heatUvPt.etaSeconds,
        etaFormatted,
      };
    }

    // 7. TIER 7: Heavy Tailwinds
    let bestTailwindPt: (typeof pointsToCheck)[0] | null = null;
    let maxTailwindKmh = 0;

    for (const p of pointsToCheck) {
      const rel = calculateRelativeWind(
        p.travelBearing,
        p.weather.windDirectionDeg,
        p.weather.windSpeedKmh,
      );
      if (rel.tailwindKmh >= 20 && rel.tailwindKmh > maxTailwindKmh) {
        maxTailwindKmh = rel.tailwindKmh;
        bestTailwindPt = p;
      }
    }

    if (bestTailwindPt && maxTailwindKmh >= 20) {
      const etaMins = Math.round(bestTailwindPt.etaSeconds / 60);
      const etaFormatted = this.formatEtaMinutes(etaMins);
      const cardinal = degreesToCardinal(bestTailwindPt.weather.windDirectionDeg);
      return {
        alertKind: 'tailwind',
        icon: '💨',
        badgeText: 'Tailwind Boost',
        title: 'Strong Tailwind Assist (Next 2h)',
        summary: `${maxTailwindKmh.toFixed(0)} km/h tailwind push in ~${etaFormatted}`,
        detailMessage: `Strong aerodynamic assist (${maxTailwindKmh.toFixed(0)} km/h tailwind push from ${cardinal}) expected around KM ${bestTailwindPt.routeKm.toFixed(1)} in ~${etaFormatted}. Faster cruising speeds with less pedaling effort!`,
        advice: 'Capitalize on this section to make fast miles with reduced energy expenditure.',
        locationKmRange: { startKm: bestTailwindPt.routeKm, endKm: bestTailwindPt.routeKm },
        etaSeconds: bestTailwindPt.etaSeconds,
        etaFormatted,
        metrics: {
          windSpeedKmh: bestTailwindPt.weather.windSpeedKmh,
          tailwindKmh: maxTailwindKmh,
          windCardinal: cardinal,
        },
      };
    }

    // 8. TIER 8: Normal Weather
    return {
      alertKind: 'normal',
      icon: curr ? curr.weatherIcon : '☀️',
      badgeText: 'Benign',
      title: 'Clear 2-Hour Trail Outlook',
      summary: curr ? `${curr.weatherDescription}, ${curr.tempC}°C` : 'Normal weather conditions',
      detailMessage:
        'No thunderstorms, heavy mud, freezing conditions, or punishing headwinds forecast for the next 2 hours of travel.',
      advice: 'Smooth conditions ahead. Maintain target cadence and enjoy the trail.',
      metrics: curr
        ? {
            precipitationMm: curr.precipitationMm,
            windSpeedKmh: curr.windSpeedKmh,
            windCardinal: curr.windCardinal,
          }
        : undefined,
    };
  });

  private findNearestSegment(routeKm: number): WeatherSegment | null {
    const segments = this.segmentForecasts();
    if (!segments || segments.length === 0) return null;
    let bestSeg = segments[0];
    let bestDist = Math.abs(bestSeg.km - routeKm);
    for (let i = 1; i < segments.length; i++) {
      const dist = Math.abs(segments[i].km - routeKm);
      if (dist < bestDist) {
        bestDist = dist;
        bestSeg = segments[i];
      }
    }
    return bestSeg;
  }
}
