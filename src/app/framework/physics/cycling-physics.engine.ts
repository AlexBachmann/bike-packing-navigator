import { Injectable } from '@angular/core';
import {
  applyFatigueDriftCore,
  applyHeatDeratingCore,
  calculateHikeSpeedCore,
  getMaxSafeDescentSpeedCore,
  solveRidingSpeedCore
} from '../../data/math/pacing-simulation-core';
import {
  G,
  ETA,
  DEFAULT_CDA,
  DEFAULT_RHO,
  STEP_METERS,
  barometricAirDensity,
  computePowerNeededForSpeed
} from '../../data/math/physics-constants';

export { G, ETA, STEP_METERS, barometricAirDensity };
export const RHO = DEFAULT_RHO;       // Nominal alpine air density (~2,000m, kg/m^3)
export const CDA = DEFAULT_CDA;       // Frontal drag area for loaded bikepacking setup (m^2)

@Injectable({
  providedIn: 'root'
})
export class CyclingPhysicsEngine {
  readonly G = G;
  readonly ETA = ETA;
  readonly RHO = RHO;
  readonly CDA = CDA;
  readonly STEP_METERS = STEP_METERS;

  getMaxSafeDescentSpeed(grade: number, crr: number, descentSkillFactor: number = 1.0): number {
    return getMaxSafeDescentSpeedCore(grade, crr, descentSkillFactor);
  }

  /**
   * Computes rider sustainable power after heat-stress derating.
   * Linear reduction above 28 C (-2% per C), floored at 0.70x.
   */
  applyHeatDerating(watts: number, apparentTempC?: number): number {
    return applyHeatDeratingCore(watts, apparentTempC);
  }

  /**
   * Computes rider sustainable power after gentle multi-hour fatigue drift.
   * No penalty up to 4 cumulative riding hours; linear decay (-0.8%/h) floored at 0.75x.
   */
  applyFatigueDrift(watts: number, cumulativeRidingHours: number): number {
    return applyFatigueDriftCore(watts, cumulativeRidingHours);
  }

  solveRidingSpeed(
    powerWatts: number,
    grade: number,
    crr: number,
    massKg: number,
    cda: number = this.CDA,
    rho?: number,
    eta: number = this.ETA,
    headwindMs: number = 0,
    elevationMeters?: number,
    descentCapCrr?: number,
    descentSkillFactor: number = 1.0
  ): number {
    return solveRidingSpeedCore(
      powerWatts,
      grade,
      crr,
      massKg,
      cda,
      rho,
      eta,
      headwindMs,
      elevationMeters,
      descentCapCrr,
      descentSkillFactor
    );
  }

  powerNeededForSpeed(
    targetKmh: number,
    grade: number,
    crr: number,
    massKg: number,
    cda: number = this.CDA,
    rho?: number,
    eta: number = this.ETA,
    headwindMs: number = 0,
    elevationMeters?: number
  ): number {
    return computePowerNeededForSpeed(
      targetKmh,
      grade,
      crr,
      massKg,
      cda,
      rho,
      eta,
      headwindMs,
      elevationMeters
    );
  }

  calculateHikeSpeed(
    grade: number,
    tracktype: string,
    massKg: number,
    baseHikeKmh: number,
    hikeSpeedFactor: number = 1.0
  ): number {
    return calculateHikeSpeedCore(grade, tracktype, massKg, baseHikeKmh, hikeSpeedFactor);
  }
}
