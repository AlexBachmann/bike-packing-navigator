import { Injectable } from '@angular/core';
import { formatDurationHours } from '../../data/math/units';
import {
  DEFAULT_DAY_SCHEDULE_CONFIG,
  DayScheduleConfig,
  DayScheduleSummary,
  NutrientFulfillment,
  NutrientMetricFulfillment,
  NutrientProfile,
  NutrientTargets,
} from '../../data/models/resupply.model';

@Injectable({
  providedIn: 'root',
})
export class ResupplyPhysicsService {
  /**
   * Active on-bike energy expenditure in kilocalories.
   * Formula: (watts * seconds) / (grossMechanicalEfficiency * 4184)
   */
  calculateActiveCalories(watts: number, ridingSeconds: number, efficiency = 0.24): number {
    const safeWatts = Math.max(0, watts);
    const safeSeconds = Math.max(0, ridingSeconds);
    const safeEff = efficiency > 0 ? efficiency : 0.24;
    return Math.round((safeWatts * safeSeconds) / (safeEff * 4184));
  }

  /**
   * Hourly Basal Metabolic Rate (BMR) via clinical Mifflin-St Jeor Equation.
   */
  calculateBmrHourly(weightKg: number, heightCm = 175, ageYears = 35, isMale = true): number {
    const safeKg = Math.max(30, weightKg || 75);
    const safeCm = Math.max(100, heightCm);
    const safeAge = Math.max(16, ageYears);
    const sexOffset = isMale ? 5 : -161;
    const dailyBmr = 10 * safeKg + 6.25 * safeCm - 5 * safeAge + sexOffset;
    return dailyBmr / 24.0;
  }

  /**
   * Daily Basal Metabolic Rate in kcal/day.
   */
  calculateBmrDaily(weightKg: number, heightCm = 175, ageYears = 35, isMale = true): number {
    return this.calculateBmrHourly(weightKg, heightCm, ageYears, isMale) * 24.0;
  }

  /**
   * Forward day schedule simulation modeling riding %, target sleep, prep/wake routine,
   * nightfall sleep triggers (~21:00), and proportionate daytime rest/resupply stops.
   */
  simulateDaySchedule(
    ridingHours: number,
    userConfig?: Partial<DayScheduleConfig>,
  ): DayScheduleSummary {
    const totalRidingHours = Math.max(0, ridingHours);
    const config: DayScheduleConfig = {
      ...DEFAULT_DAY_SCHEDULE_CONFIG,
      ...userConfig,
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
   * Multi-nutrient target calculation based on active work, inactive BMR,
   * percentage-based safety buffer, and sports physiology ratios.
   */
  calculateNutrientTargets(
    _distanceMiles: number,
    ridingHours: number,
    schedule: DayScheduleSummary,
    riderWeightKg: number = 75,
    watts: number = 150,
    userAdjustmentCalories: number = 0,
    safetyBufferPercent: number = 0,
  ): NutrientTargets {
    const safeRidingHours = Math.max(0, ridingHours);
    const ridingSeconds = safeRidingHours * 3600;

    const activeCalories = this.calculateActiveCalories(watts, ridingSeconds, 0.24);

    const bmrHourly = this.calculateBmrHourly(riderWeightKg, 175, 35, true);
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

    const fluidsTargetMl = Math.round(safeRidingHours * 650 + awakeOffBikeHours * 125);
    const sodiumTargetMg = Math.round(safeRidingHours * 600 + awakeOffBikeHours * 95);
    const potassiumTargetMg = Math.round(safeRidingHours * 200 + awakeOffBikeHours * 130);
    const magnesiumTargetMg = Math.round(safeRidingHours * 40 + awakeOffBikeHours * 15);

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
    };
  }

  /**
   * Computes nutritional fulfillment percentages across all core dimensions.
   * Intentional contract: target === 0 yields 100%.
   */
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

  /**
   * Formats elapsed hours into human-readable duration (e.g. "4h 30m", "1h 00m", "2d 2h").
   */
  formatDuration(hours: number): string {
    return formatDurationHours(hours);
  }
}
