import { Injectable } from '@angular/core';
import { KM_PER_MILE, formatDurationHours } from '../../data/math/units';
import {
  DEFAULT_DAY_SCHEDULE_CONFIG,
  DayScheduleConfig,
  DayScheduleSummary,
  MultiStopItinerarySummary,
  NutrientFulfillment,
  NutrientMetricFulfillment,
  NutrientProfile,
  NutrientTargets,
  ResupplyLegPlan,
} from '../../data/models/resupply.model';

export interface RiderDemographics {
  heightCm?: number;
  ageYears?: number;
  isMale?: boolean;
}

export interface WeatherHydrationConditions {
  apparentTempC?: number;
  relativeHumidity?: number;
}

export interface SolarScheduleBounds {
  sunriseHour?: number;
  sunsetHour?: number;
}

export interface MultiStopLegInput {
  id: string;
  name: string;
  distanceMiles: number;
  ridingHours: number;
  carryOverCalories?: number;
  startMile?: number;
  endMile?: number;
  packedCalories?: number;
  packedFluidsMl?: number;
  packWeightKg?: number;
}

@Injectable({
  providedIn: 'root',
})
export class ResupplyPhysicsService {
  calculateActiveCalories(watts: number, ridingSeconds: number, efficiency = 0.24): number {
    const safeWatts = Math.max(0, watts);
    const safeSeconds = Math.max(0, ridingSeconds);
    const safeEff = efficiency > 0 ? efficiency : 0.24;
    return Math.round((safeWatts * safeSeconds) / (safeEff * 4184));
  }

  calculateBmrHourly(weightKg: number, heightCm = 175, ageYears = 35, isMale = true): number {
    const safeKg = Math.max(30, weightKg || 75);
    const safeCm = Math.max(100, heightCm);
    const safeAge = Math.max(16, ageYears);
    const sexOffset = isMale ? 5 : -161;
    const dailyBmr = 10 * safeKg + 6.25 * safeCm - 5 * safeAge + sexOffset;
    return dailyBmr / 24.0;
  }

  calculateBmrDaily(weightKg: number, heightCm = 175, ageYears = 35, isMale = true): number {
    return this.calculateBmrHourly(weightKg, heightCm, ageYears, isMale) * 24.0;
  }

  simulateDaySchedule(
    ridingHours: number,
    userConfig?: Partial<DayScheduleConfig>,
    solar?: SolarScheduleBounds,
  ): DayScheduleSummary {
    const totalRidingHours = Math.max(0, ridingHours);
    const config: DayScheduleConfig = {
      ...DEFAULT_DAY_SCHEDULE_CONFIG,
      ...userConfig,
      ...(solar?.sunriseHour !== undefined && Number.isFinite(solar.sunriseHour)
        ? { departureHour: solar.sunriseHour }
        : {}),
      ...(solar?.sunsetHour !== undefined && Number.isFinite(solar.sunsetHour)
        ? { nightfallHour: solar.sunsetHour }
        : {}),
    };

    if (totalRidingHours <= 0.0001) {
      return {
        ridingHours: 0,
        sleepHours: 0,
        prepWakeHours: 0,
        daytimeOffBikeHours: 0,
        totalElapsedHours: 0,
        sleepCyclesCount: 0,
        arrivalHour: config.departureHour,
        arrivesAfterNightfall: false,
      };
    }

    const sleepHoursTarget = Math.max(1.0, Math.min(12.0, config.targetSleepHours));
    const prepWakeHours = Math.max(0.0, Math.min(4.0, config.prepWakeHours));
    const sleepBlockDuration = sleepHoursTarget + prepWakeHours;
    const wakingHoursPerDay = Math.max(1.0, 24.0 - sleepBlockDuration);

    const clampedRidingPct = Math.max(0.1, Math.min(0.85, config.dailyRidingPercent));
    const dailyRidingHours = Math.min(wakingHoursPerDay * 0.95, 24.0 * clampedRidingPct);
    const ridingRatio = dailyRidingHours / wakingHoursPerDay;

    let remainingRiding = totalRidingHours;
    let clockHour = config.departureHour % 24;
    let totalDaytimeOffBike = 0;
    let totalElapsed = 0;
    let totalSleep = 0;
    let totalPrepWake = 0;
    let sleepCyclesCount = 0;

    let iterations = 0;
    const maxIterations = 500;

    while (remainingRiding > 0.0001 && iterations < maxIterations) {
      iterations++;

      let hoursUntilNightfall = config.nightfallHour - clockHour;
      if (hoursUntilNightfall <= 0) {
        hoursUntilNightfall += 24;
      }

      const availableWakingBeforeNightfall = Math.min(hoursUntilNightfall, wakingHoursPerDay);
      const maxRidingBeforeNightfall = availableWakingBeforeNightfall * ridingRatio;

      if (remainingRiding <= maxRidingBeforeNightfall) {
        const dayFractionNeeded = remainingRiding / ridingRatio;
        const daytimeOffBike = dayFractionNeeded - remainingRiding;

        totalDaytimeOffBike += daytimeOffBike;
        totalElapsed += dayFractionNeeded;
        clockHour = (clockHour + dayFractionNeeded) % 24;
        remainingRiding = 0;
      } else {
        remainingRiding -= maxRidingBeforeNightfall;
        const daytimeOffBike = availableWakingBeforeNightfall - maxRidingBeforeNightfall;

        totalDaytimeOffBike += daytimeOffBike;
        totalElapsed += availableWakingBeforeNightfall;

        totalSleep += sleepHoursTarget;
        totalPrepWake += prepWakeHours;
        totalElapsed += sleepBlockDuration;
        sleepCyclesCount += 1;

        clockHour = (config.nightfallHour + sleepBlockDuration) % 24;
      }
    }

    const roundedRiding = Math.round(totalRidingHours * 10) / 10;
    const roundedSleep = Math.round(totalSleep * 10) / 10;
    const roundedPrepWake = Math.round(totalPrepWake * 10) / 10;
    const roundedDaytimeOffBike = Math.round(totalDaytimeOffBike * 10) / 10;
    const roundedTotalElapsed = Math.round(totalElapsed * 10) / 10;
    const arrivalHour = Math.round(clockHour * 10) / 10;
    // Intentional domain contract: preserves existing arrivesAfterNightfall semantics
    const arrivesAfterNightfall =
      sleepCyclesCount > 0 || arrivalHour >= config.nightfallHour || clockHour < config.departureHour;

    return {
      ridingHours: roundedRiding,
      sleepHours: roundedSleep,
      prepWakeHours: roundedPrepWake,
      daytimeOffBikeHours: roundedDaytimeOffBike,
      totalElapsedHours: roundedTotalElapsed,
      sleepCyclesCount,
      arrivalHour,
      arrivesAfterNightfall,
    };
  }

  /**
   * Multi-nutrient target calculation with optional personalized BMR demographics,
   * heat/humidity-adjusted hydration/sodium rates, and GI carb-oxidation guidance.
   */
  calculateNutrientTargets(
    _distanceMiles: number,
    ridingHours: number,
    schedule: DayScheduleSummary,
    riderWeightKg: number = 75,
    watts: number = 150,
    userAdjustmentCalories: number = 0,
    safetyBufferPercent: number = 0,
    demographics?: RiderDemographics,
    weather?: WeatherHydrationConditions,
  ): NutrientTargets {
    const safeRidingHours = Math.max(0, ridingHours);
    const ridingSeconds = safeRidingHours * 3600;

    const activeCalories = this.calculateActiveCalories(watts, ridingSeconds, 0.24);

    const bmrHourly = this.calculateBmrHourly(
      riderWeightKg,
      demographics?.heightCm ?? 175,
      demographics?.ageYears ?? 35,
      demographics?.isMale ?? true,
    );
    const sleepCalories = schedule.sleepHours * bmrHourly * 1.0;
    const awakeOffBikeHours = schedule.daytimeOffBikeHours + schedule.prepWakeHours;
    const awakeOffBikeCalories = awakeOffBikeHours * bmrHourly * 1.25;
    const inactiveCalories = Math.round(sleepCalories + awakeOffBikeCalories);

    const baseCalories = activeCalories + inactiveCalories;
    const safeBufferPct =
      typeof safetyBufferPercent === 'number' && Number.isFinite(safetyBufferPercent)
        ? safetyBufferPercent
        : 0;
    const safetyBufferCalories = Math.round(baseCalories * (safeBufferPct / 100));
    const safeAdjustment =
      typeof userAdjustmentCalories === 'number' && Number.isFinite(userAdjustmentCalories)
        ? userAdjustmentCalories
        : 0;
    const totalCaloriesTarget = Math.max(500, baseCalories + safetyBufferCalories + safeAdjustment);

    const carbsTargetGrams = Math.round((totalCaloriesTarget * 0.55) / 4.0);
    const proteinTargetGrams = Math.round((totalCaloriesTarget * 0.15) / 4.0);
    const fatTargetGrams = Math.round((totalCaloriesTarget * 0.3) / 9.0);

    // Weather-scaled sweat/hydration (650..1350 mL/h) & sodium (600..1200 mg/h)
    let fluidRateMlPerHour = 650;
    let sodiumRateMgPerHour = 600;
    let weatherAdjusted = false;

    if (
      weather &&
      (typeof weather.apparentTempC === 'number' || typeof weather.relativeHumidity === 'number')
    ) {
      weatherAdjusted = true;
      const appTemp =
        typeof weather.apparentTempC === 'number' && Number.isFinite(weather.apparentTempC)
          ? weather.apparentTempC
          : 20;
      const humidity =
        typeof weather.relativeHumidity === 'number' && Number.isFinite(weather.relativeHumidity)
          ? Math.max(0, Math.min(100, weather.relativeHumidity))
          : 40;
      const tempFactor = Math.max(0, Math.min(1, (appTemp - 20) / 18));
      const humFactor = Math.max(0, (humidity - 50) / 50) * 0.2;
      const heatScale = Math.min(1, tempFactor + humFactor);
      fluidRateMlPerHour = Math.round(650 + heatScale * (1350 - 650));
      sodiumRateMgPerHour = Math.round(600 + heatScale * (1200 - 600));
    }

    const fluidsTargetMl = Math.round(
      safeRidingHours * fluidRateMlPerHour + awakeOffBikeHours * 125,
    );
    const sodiumTargetMg = Math.round(
      safeRidingHours * sodiumRateMgPerHour + awakeOffBikeHours * 95,
    );
    const potassiumTargetMg = Math.round(safeRidingHours * 200 + awakeOffBikeHours * 130);
    const magnesiumTargetMg = Math.round(safeRidingHours * 40 + awakeOffBikeHours * 15);

    // GI carbohydrate oxidation rate target (g/hr)
    const carbsPerHourGrams =
      safeRidingHours > 0.05
        ? Math.round((carbsTargetGrams / safeRidingHours) * 10) / 10
        : 0;
    const giOxidationStatus: 'low' | 'optimal' | 'high' | 'excess' =
      carbsPerHourGrams < 45
        ? 'low'
        : carbsPerHourGrams <= 90
          ? 'optimal'
          : carbsPerHourGrams <= 110
            ? 'high'
            : 'excess';

    return {
      baseCalories,
      safetyBufferCalories,
      safetyBufferPercent: safeBufferPct,
      userAdjustmentCalories: safeAdjustment,
      totalCaloriesTarget,
      carbsTargetGrams,
      proteinTargetGrams,
      fatTargetGrams,
      sodiumTargetMg,
      potassiumTargetMg,
      magnesiumTargetMg,
      fluidsTargetMl,
      carbsPerHourGrams,
      giOxidationStatus,
      fluidRateMlPerHour,
      sodiumRateMgPerHour,
      weatherAdjusted,
    };
  }

  /**
   * Simulates a chained multi-stop resupply itinerary carrying over surplus calories
   * between sequential legs.
   */
  simulateMultiStopItinerary(
    legs: MultiStopLegInput[],
    baseConfig?: Partial<DayScheduleConfig>,
    riderWeightKg = 75,
    watts = 150,
    demographics?: RiderDemographics,
    weather?: WeatherHydrationConditions,
  ): MultiStopItinerarySummary {
    const plannedLegs: ResupplyLegPlan[] = [];
    let runningStartMile = 0;
    let carryoverIn = 0;
    let totalDistanceMiles = 0;
    let totalRidingHours = 0;
    let totalTargetCalories = 0;
    let totalPackedCalories = 0;
    let peakPackWeightKg = 0;

    for (const leg of legs) {
      const distMiles = Math.max(0, leg.distanceMiles);
      const rideHrs = Math.max(0, leg.ridingHours);
      const startMile = leg.startMile ?? runningStartMile;
      const endMile = leg.endMile ?? startMile + distMiles;
      runningStartMile = endMile;

      const schedule = this.simulateDaySchedule(rideHrs, baseConfig);
      const incomingCarryover = leg.carryOverCalories ?? carryoverIn;
      const targets = this.calculateNutrientTargets(
        distMiles,
        rideHrs,
        schedule,
        riderWeightKg,
        watts,
        -Math.max(0, incomingCarryover),
        0,
        demographics,
        weather,
      );

      const packedCalories = leg.packedCalories ?? targets.totalCaloriesTarget;
      const carryoverOut = Math.max(0, packedCalories - targets.totalCaloriesTarget);
      carryoverIn = carryoverOut;

      const packWeightKg =
        leg.packWeightKg ?? Math.round(((packedCalories / 4200) * 1.0) * 100) / 100;

      plannedLegs.push({
        id: leg.id,
        label: leg.name,
        startMile,
        endMile,
        distanceKm: Math.round(distMiles * KM_PER_MILE * 10) / 10,
        distanceMiles: Math.round(distMiles * 10) / 10,
        estimatedRidingHours: Math.round(rideHrs * 10) / 10,
        targetCalories: targets.totalCaloriesTarget,
        packedCalories,
        carryoverCaloriesOut: Math.round(carryoverOut),
        targetFluidsMl: targets.fluidsTargetMl,
        packedFluidsMl: leg.packedFluidsMl ?? targets.fluidsTargetMl,
        packWeightKg,
      });

      totalDistanceMiles += distMiles;
      totalRidingHours += rideHrs;
      totalTargetCalories += targets.totalCaloriesTarget;
      totalPackedCalories += packedCalories;
      if (packWeightKg > peakPackWeightKg) {
        peakPackWeightKg = packWeightKg;
      }
    }

    return {
      legs: plannedLegs,
      totalDistanceKm: Math.round(totalDistanceMiles * KM_PER_MILE * 10) / 10,
      totalDistanceMiles: Math.round(totalDistanceMiles * 10) / 10,
      totalRidingHours: Math.round(totalRidingHours * 10) / 10,
      totalTargetCalories,
      totalPackedCalories,
      peakPackWeightKg,
    };
  }

  calculateFulfillment(current: NutrientProfile, targets: NutrientTargets): NutrientFulfillment {
    const calcMetric = (val: number, tgt: number): NutrientMetricFulfillment => {
      const safeVal = Math.max(0, val || 0);
      const safeTgt = Math.max(0, tgt || 0);
      const percentage = safeTgt > 0 ? Math.round((safeVal / safeTgt) * 100) : 100;
      return {
        current: Math.round(safeVal),
        target: Math.round(safeTgt),
        percentage,
      };
    };

    return {
      calories: calcMetric(current.calories, targets.totalCaloriesTarget),
      carbs: calcMetric(current.carbs, targets.carbsTargetGrams),
      protein: calcMetric(current.protein, targets.proteinTargetGrams),
      fat: calcMetric(current.fat, targets.fatTargetGrams),
      sodium: calcMetric(current.sodium, targets.sodiumTargetMg),
      fluids: calcMetric(current.fluids, targets.fluidsTargetMl),
    };
  }

  formatDuration(hours: number): string {
    return formatDurationHours(hours);
  }
}
