import { Injectable } from '@angular/core';
import {
  G,
  ETA,
  DEFAULT_CDA,
  DEFAULT_RHO,
  STEP_METERS,
  barometricAirDensity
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

  getMaxSafeDescentSpeed(grade: number, crr: number): number {
    if (crr <= 0.008) return 60.0;
    if (crr <= 0.015) return 42.0;
    if (crr <= 0.025) return 32.0;
    return 22.0;
  }

  /**
   * Computes rider sustainable power after heat-stress derating.
   * Linear reduction above 28 C (-2% per C), floored at 0.70x.
   */
  applyHeatDerating(watts: number, apparentTempC?: number): number {
    if (apparentTempC === undefined || !Number.isFinite(apparentTempC) || apparentTempC <= 28) {
      return watts;
    }
    const factor = Math.max(0.70, 1 - (apparentTempC - 28) * 0.02);
    return watts * factor;
  }

  /**
   * Computes rider sustainable power after gentle multi-hour fatigue drift.
   * No penalty up to 4 cumulative riding hours; linear decay (-0.8%/h) floored at 0.75x.
   */
  applyFatigueDrift(watts: number, cumulativeRidingHours: number): number {
    if (!Number.isFinite(cumulativeRidingHours) || cumulativeRidingHours <= 4) {
      return watts;
    }
    const factor = Math.max(0.75, 1 - (cumulativeRidingHours - 4) * 0.008);
    return watts * factor;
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
    elevationMeters?: number
  ): number {
    const effectiveRho =
      rho !== undefined && Number.isFinite(rho)
        ? rho
        : elevationMeters !== undefined && Number.isFinite(elevationMeters)
          ? barometricAirDensity(elevationMeters)
          : this.RHO;

    const theta = Math.atan(grade);
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    const A = 0.5 * effectiveRho * cda;
    const B = massKg * this.G * (sinTheta + crr * cosTheta);
    const pWheel = Math.max(0, powerWatts * eta);
    const w = Number.isFinite(headwindMs) ? headwindMs : 0;

    const residual = (v: number): number => {
      const vRel = v + w;
      return A * vRel * Math.abs(vRel) * v + B * v - pWheel;
    };

    const derivative = (v: number): number => {
      const vRel = v + w;
      const absRel = Math.abs(vRel);
      return A * (2 * absRel * v + vRel * absRel) + B;
    };

    // Fast path for zero-wind coasting descent
    if (w === 0 && B < 0 && pWheel <= 0) {
      const vTerm = Math.sqrt(Math.abs(B) / A);
      return Math.round(Math.min(this.getMaxSafeDescentSpeed(grade, crr), vTerm * 3.6) * 100) / 100;
    }

    let v: number;
    if (B < 0) {
      const vTerm = Math.sqrt(Math.abs(B) / A);
      v = Math.max(0.5, vTerm + (w < 0 ? Math.abs(w) : 0) + 1.0);
    } else if (w < 0) {
      v = Math.max(1.0, Math.abs(w) + 1.0);
    } else {
      v = Math.max(1.0, pWheel / (B + 1.0));
    }

    let newtonConverged = false;
    for (let iter = 0; iter < 12; iter++) {
      const f = residual(v);
      const fPrime = derivative(v);
      if (!Number.isFinite(f) || !Number.isFinite(fPrime) || fPrime <= 1e-6) {
        break;
      }

      const vNext = v - f / fPrime;
      if (!Number.isFinite(vNext) || vNext <= 0.1) {
        break;
      }
      if (Math.abs(vNext - v) < 1e-5) {
        v = vNext;
        newtonConverged = Math.abs(residual(v)) < 0.5;
        break;
      }
      v = vNext;
    }

    if (!newtonConverged) {
      v = this.solveSpeedByBisection(residual, w);
    }

    let speedKmh = Math.max(0.1, v) * 3.6;

    if (grade < 0) {
      speedKmh = Math.min(this.getMaxSafeDescentSpeed(grade, crr), speedKmh);
    }

    return Math.round(speedKmh * 100) / 100;
  }

  private solveSpeedByBisection(residual: (v: number) => number, headwindMs: number): number {
    const minV = 0.1;
    let hi = Math.max(10.0, Math.abs(headwindMs) + 20.0);
    let fHi = residual(hi);
    let guard = 0;
    while (fHi < 0 && hi < 120.0 && guard < 12) {
      hi *= 1.6;
      fHi = residual(hi);
      guard++;
    }

    if (fHi <= 0) {
      return hi;
    }

    // For strong tailwinds where residual can dip negative above a local peak,
    // pick a lower bound where residual is strictly negative so we land on the
    // physically stable high-speed equilibrium root.
    let lo = minV;
    if (headwindMs < 0) {
      const tailwindEq = Math.max(minV, Math.abs(headwindMs));
      if (tailwindEq < hi && residual(tailwindEq) < 0) {
        lo = tailwindEq;
      }
    }

    if (residual(lo) >= 0) {
      if (residual(minV) >= 0) {
        return minV;
      }
      lo = minV;
    }

    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      const fMid = residual(mid);
      if (Math.abs(fMid) < 1e-4 || hi - lo < 1e-5) {
        return mid;
      }
      if (fMid < 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return 0.5 * (lo + hi);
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
    const effectiveRho =
      rho !== undefined && Number.isFinite(rho)
        ? rho
        : elevationMeters !== undefined && Number.isFinite(elevationMeters)
          ? barometricAirDensity(elevationMeters)
          : this.RHO;

    const v = Math.max(0.1, targetKmh / 3.6);
    const vRel = v + (Number.isFinite(headwindMs) ? headwindMs : 0);
    const theta = Math.atan(grade);
    const A = 0.5 * effectiveRho * cda;
    const B = massKg * this.G * (Math.sin(theta) + crr * Math.cos(theta));
    const pWheel = A * vRel * Math.abs(vRel) * v + B * v;
    const pRider = pWheel / eta;
    return Math.max(0, Math.round(pRider * 10) / 10);
  }

  calculateHikeSpeed(
    grade: number,
    tracktype: string,
    massKg: number,
    baseHikeKmh: number
  ): number {
    const positiveGrade = Math.max(0, grade);
    const gradeFactor = 1.0 / (1.0 + 5.0 * positiveGrade);

    const tt = (tracktype || '').toLowerCase();
    let firmnessFactor = 0.95;
    if (tt === 'grade1') firmnessFactor = 1.00;
    else if (tt === 'grade2') firmnessFactor = 0.95;
    else if (tt === 'grade3') firmnessFactor = 0.85;
    else if (tt === 'grade4') firmnessFactor = 0.75;
    else if (tt === 'grade5') firmnessFactor = 0.65;

    const weightFactor = Math.max(0.75, Math.min(1.20, (85.0 / Math.max(40, massKg)) ** 0.25));

    const speed = baseHikeKmh * gradeFactor * firmnessFactor * weightFactor;
    return Math.max(0.8, Math.round(speed * 100) / 100);
  }
}
