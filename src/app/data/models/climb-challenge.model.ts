/**
 * Pure models for climb all-time ranking challenges, live climb pacing projections,
 * and locally stored completed climb performances. Zero Angular DI, zero browser globals.
 */

import type { PaceMode } from './settings.model';

export interface ClimbBenchmarkTarget {
  /** 1-indexed all-time rank being referenced or chased */
  rank: number;
  totalRanked: number;
  durationSec: number;
  timeFormatted: string;
  riderName?: string;
  year?: number;
  /** Signed gap vs this target: projectedSec - targetDurationSec (+ behind, - ahead) */
  deltaSec: number;
  isRecordPace: boolean;
  isEstimatedRank: boolean;
}

export interface ClimbLiveChallenge {
  fastestRecord: ClimbBenchmarkTarget;
  chasingTarget: ClimbBenchmarkTarget;
  projectedTotalSeconds: number;
  projectedTotalFormatted: string;
  estimatedRemainingSeconds: number;
  estimatedRemainingFormatted: string;
  /** Live wall-clock elapsed time on the current climb when entered cleanly via base */
  elapsedSeconds: number | null;
  elapsedFormatted: string | null;
  projectedRank: number;
  totalRanked: number;
  livePaceMultiplier: number;
}

export interface CompletedClimbAttempt {
  climbId: string;
  climbName: string;
  routeId: string;
  durationSec: number;
  durationFormatted: string;
  rank: number | null;
  totalRanked: number | null;
  /** 0..100 percentage of the field finished behind this time (e.g. 88 = top 12%) */
  percentileFaster: number | null;
  avgSpeedKmh: number;
  vamMetersPerHour: number;
  completedAtMs: number;
  paceMode: PaceMode;
  estimatedWatts: number | null;
  recordGapSec: number | null;
  simulated: boolean;
}

export interface ClimbSavedPerformance {
  bestAttempt: CompletedClimbAttempt;
  latestAttempt: CompletedClimbAttempt;
  attemptCount: number;
}

export interface ActiveClimbSession {
  routeId: string;
  climbId: string;
  climbName: string;
  startMile: number;
  endMile: number;
  lengthKm: number;
  elevationGainMeters: number;
  enteredViaBase: boolean;
  startedAtMs: number;
  lastMile: number;
  lastUpdateMs: number;
  maxMileReached: number;
  activeSimulated: boolean;
}
