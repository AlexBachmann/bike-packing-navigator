/**
 * Pure client-side Zwift `.zwo` workout generator for individual climbs.
 * Uses canonical `physics-constants.ts` and 500 m centered gradient smoothing.
 * Produces printable ASCII XML compatible with Zwift desktop/mobile.
 */

import { Climb } from '../models/elevation.model';
import { SurfaceInterval } from '../models/physics.model';
import { AnyTrackPointTuple } from './geo-math';
import {
  DEFAULT_CDA,
  ETA,
  G,
  barometricAirDensity,
  computeSurfaceCrr
} from './physics-constants';

export interface ClimbZwoOptions {
  ftpWatts: number;
  totalMassKg: number;
  routeName: string;
  mode: 'erg' | 'freeride';
  warmupKm?: number;
}

function toAscii(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function lookupElevation(points: readonly AnyTrackPointTuple[], targetKm: number): number {
  if (!points.length) return 0;
  if (targetKm <= points[0][3]) return points[0][2];
  const last = points[points.length - 1];
  if (targetKm >= last[3]) return last[2];

  let low = 0;
  let high = points.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid][3] <= targetKm && points[mid + 1] && points[mid + 1][3] >= targetKm) {
      const p1 = points[mid];
      const p2 = points[mid + 1];
      const span = p2[3] - p1[3];
      if (span <= 1e-6) return p1[2];
      const t = (targetKm - p1[3]) / span;
      return p1[2] + t * (p2[2] - p1[2]);
    }
    if (points[mid][3] < targetKm) low = mid + 1;
    else high = mid - 1;
  }
  return last[2];
}

function lookupCrr(intervals: readonly SurfaceInterval[], km: number): number {
  if (!intervals.length) {
    return computeSurfaceCrr('gravel', 'grade2', 'unclassified');
  }
  for (const [start, end, roadClass, surface, tracktype] of intervals) {
    if (km >= start && km <= end) {
      return computeSurfaceCrr(surface, tracktype, roadClass);
    }
  }
  return computeSurfaceCrr('gravel', 'grade2', 'unclassified');
}

function solveSpeedMs(powerWatts: number, grade: number, crr: number, massKg: number, eleM: number): number {
  const rho = barometricAirDensity(eleM);
  const theta = Math.atan(grade);
  const A = 0.5 * rho * DEFAULT_CDA;
  const B = massKg * G * (Math.sin(theta) + crr * Math.cos(theta));
  const pWheel = Math.max(10, powerWatts * ETA);

  let v = B < 0 ? Math.sqrt(Math.abs(B) / A) + 1.0 : Math.max(1.0, pWheel / (B + 1.0));
  for (let i = 0; i < 12; i++) {
    const f = A * v * v * v + B * v - pWheel;
    const fp = 3 * A * v * v + B;
    if (Math.abs(fp) < 1e-9) break;
    const next = v - f / fp;
    if (Math.abs(next - v) < 1e-5) {
      v = next;
      break;
    }
    v = Math.max(0.5, next);
  }
  return Math.max(0.8, v);
}

/**
 * Generates a printable-ASCII Zwift `.zwo` workout XML for a single climb.
 */
export function generateClimbZwoXml(
  climb: Climb,
  trackPoints: readonly AnyTrackPointTuple[],
  surfaceIntervals: readonly SurfaceInterval[],
  options: ClimbZwoOptions
): string {
  const ftp = Math.max(50, Math.round(options.ftpWatts || 200));
  const massKg = Math.max(40, options.totalMassKg || 89);
  const warmupKm = Math.max(0, options.warmupKm ?? 0.5);
  const workoutName = toAscii(`${options.routeName || 'Bikepack'}: ${climb.name}`);
  const desc = toAscii(
    `${climb.lengthKm.toFixed(1)} km, +${Math.round(climb.elevationGainMeters)} m, avg ${climb.avgGradePercent.toFixed(1)}% (${options.mode.toUpperCase()})`
  );

  const lines: string[] = [
    '<workout_file>',
    '  <author>Bikepack Navigator</author>',
    `  <name>${escapeXml(workoutName)}</name>`,
    `  <description>${escapeXml(desc)}</description>`,
    '  <sportType>bike</sportType>',
    '  <tags>',
    '    <tag name="Bikepacking"/>',
    '    <tag name="Climbing"/>',
    '  </tags>',
    '  <workout>'
  ];

  if (warmupKm > 0) {
    lines.push('    <Warmup Duration="300" PowerLow="0.50" PowerHigh="0.70"/>');
  }

  const startKm = Math.max(0, climb.startKm);
  const endKm = Math.max(startKm + 0.1, climb.endKm);
  const blockKm = 0.5; // 500 m blocks
  const numBlocks = Math.max(1, Math.ceil((endKm - startKm) / blockKm));
  const rideWatts = ftp * 0.80;

  for (let i = 0; i < numBlocks; i++) {
    const segStart = startKm + i * blockKm;
    const segEnd = Math.min(endKm, segStart + blockKm);
    const segLenM = Math.max(50, (segEnd - segStart) * 1000);
    const midKm = (segStart + segEnd) / 2;

    // 500 m centered gradient smoothing window
    const winStart = Math.max(startKm, midKm - 0.25);
    const winEnd = Math.min(endKm, midKm + 0.25);
    const winSpanM = Math.max(50, (winEnd - winStart) * 1000);

    let smoothedGrade = climb.avgGradePercent / 100;
    let eleM = climb.startElevationMeters;
    if (trackPoints.length >= 2) {
      const e1 = lookupElevation(trackPoints, winStart);
      const e2 = lookupElevation(trackPoints, winEnd);
      smoothedGrade = (e2 - e1) / winSpanM;
      eleM = (e1 + e2) / 2;
    }

    const crr = lookupCrr(surfaceIntervals, midKm);
    const speedMs = solveSpeedMs(rideWatts, smoothedGrade, crr, massKg, eleM);
    const durationSec = Math.max(20, Math.min(1800, Math.round(segLenM / speedMs)));

    if (options.mode === 'freeride') {
      const gradientPct = Math.round(Math.max(-5, Math.min(20, smoothedGrade * 100)) * 10) / 10;
      lines.push(`    <FreeRide Duration="${durationSec}" FlatRoad="0" Grade="${gradientPct.toFixed(1)}"/>`);
    } else {
      // Scale ERG target gently by grade relative to endurance tempo
      const gradeFactor = Math.max(0.60, Math.min(1.15, 0.72 + smoothedGrade * 3.0));
      const power = gradeFactor.toFixed(2);
      lines.push(`    <SteadyState Duration="${durationSec}" Power="${power}"/>`);
    }
  }

  lines.push('    <Cooldown Duration="180" PowerLow="0.65" PowerHigh="0.45"/>');
  lines.push('  </workout>', '</workout_file>');

  return lines.join('\n');
}
