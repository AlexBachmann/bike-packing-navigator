/**
 * Pure all-time climb rank lookup and live climb ETA/chasing-target projection helpers.
 * Zero Angular DI, zero browser globals.
 */

import type {
  ClimbBenchmarkTarget,
  ClimbLiveChallenge
} from '../models/climb-challenge.model';
import type { EmpiricalClimbStats } from '../models/empirical.model';

interface RankedEntry {
  rank: number;
  durationSec: number;
  riderName?: string;
  year?: number;
}

/** Formats duration in stopwatch form (`H:MM:SS` when >= 1h, else `M:SS`). */
export function formatClimbClockDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Formats a signed time gap cleanly (`+12m 05s` or `-1m 30s`). */
export function formatSignedClimbDelta(deltaSec: number): string {
  const rounded = Math.round(Number.isFinite(deltaSec) ? deltaSec : 0);
  const sign = rounded >= 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  if (h > 0) return `${sign}${h}h ${m}m`;
  if (m > 0) return `${sign}${m}m ${s}s`;
  return `${sign}${s}s`;
}

function getNamedEntriesCount(stats: EmpiricalClimbStats): number {
  return (stats.leaderboard?.length ?? 0) + (stats.tailRanks?.length ?? 0);
}

function getRankedEntryAt(stats: EmpiricalClimbStats, index: number): RankedEntry | null {
  const lb = stats.leaderboard ?? [];
  if (index < 0) return null;
  if (index < lb.length) {
    const row = lb[index];
    return {
      rank: row.rank || index + 1,
      durationSec: row.durationSec,
      riderName: row.name,
      year: row.year
    };
  }
  const tailIdx = index - lb.length;
  const tail = stats.tailRanks ?? [];
  if (tailIdx >= 0 && tailIdx < tail.length) {
    const row = tail[tailIdx];
    return {
      rank: lb.length + tailIdx + 1,
      durationSec: row[0],
      riderName: row[1],
      year: row[2]
    };
  }
  return null;
}

/**
 * Interpolates a conservative rank when `tailRanks` is absent and `durationSec` falls
 * beyond the named `leaderboard` entries using P10 / P50 / P90 percentiles.
 */
function interpolateTailTarget(
  stats: EmpiricalClimbStats,
  durationSec: number,
  totalRanked: number
): { rank: number; chasingDurationSec: number; isEstimated: boolean } {
  const lb = stats.leaderboard ?? [];
  const lastLb = lb.length > 0 ? lb[lb.length - 1] : null;
  const rStart = lastLb ? lb.length : Math.max(1, Math.round(totalRanked * 0.1));
  const dStart = lastLb ? lastLb.durationSec : stats.durationSecP10;

  const knots: Array<{ rank: number; dur: number }> = [{ rank: 1, dur: lb[0]?.durationSec ?? stats.durationSecP10 }];
  if (lastLb) {
    knots.push({ rank: rStart, dur: dStart });
  }
  const p10Rank = Math.max(rStart, Math.round(totalRanked * 0.1));
  const p50Rank = Math.max(p10Rank + 1, Math.round(totalRanked * 0.5));
  const p90Rank = Math.max(p50Rank + 1, Math.round(totalRanked * 0.9));
  const endRank = Math.max(p90Rank + 1, totalRanked);

  if (stats.durationSecP10 > knots[knots.length - 1].dur) {
    knots.push({ rank: p10Rank, dur: stats.durationSecP10 });
  }
  if (stats.durationSecP50 > knots[knots.length - 1].dur) {
    knots.push({ rank: p50Rank, dur: stats.durationSecP50 });
  }
  if (stats.durationSecP90 > knots[knots.length - 1].dur) {
    knots.push({ rank: p90Rank, dur: stats.durationSecP90 });
  }
  knots.push({ rank: endRank, dur: Math.max(knots[knots.length - 1].dur * 1.4, stats.durationSecP90 * 1.35) });

  for (let i = 1; i < knots.length; i++) {
    if (durationSec <= knots[i].dur) {
      const k0 = knots[i - 1];
      const k1 = knots[i];
      const t = Math.max(0, Math.min(1, (durationSec - k0.dur) / Math.max(1, k1.dur - k0.dur)));
      const estRank = Math.max(1, Math.min(totalRanked, Math.round(k0.rank + t * (k1.rank - k0.rank))));
      const targetDur = Math.round(k0.dur + ((Math.max(1, estRank - 1) - k0.rank) / Math.max(1, k1.rank - k0.rank)) * (k1.dur - k0.dur));
      return {
        rank: estRank,
        chasingDurationSec: Math.max(1, Math.min(durationSec, targetDur)),
        isEstimated: true
      };
    }
  }

  return {
    rank: totalRanked,
    chasingDurationSec: knots[knots.length - 1].dur,
    isEstimated: true
  };
}

/**
 * Evaluates all-time placement and identifies the #1 record + the immediate rider/rank
 * the user is currently chasing at `projectedDurationSec`.
 */
export function evaluateAllTimeClimbRank(
  stats: EmpiricalClimbStats | null | undefined,
  projectedDurationSec: number
): {
  fastestRecord: ClimbBenchmarkTarget;
  chasingTarget: ClimbBenchmarkTarget;
  projectedRank: number;
  totalRanked: number;
} | null {
  if (!stats || !stats.leaderboard?.length || !Number.isFinite(projectedDurationSec) || projectedDurationSec <= 0) {
    return null;
  }

  const safeProjected = Math.max(1, Math.round(projectedDurationSec));
  const namedCount = getNamedEntriesCount(stats);
  const totalRanked = Math.max(namedCount, stats.validAttempts || 0, 1);

  const first = getRankedEntryAt(stats, 0)!;
  const fastestRecord: ClimbBenchmarkTarget = {
    rank: 1,
    totalRanked,
    durationSec: first.durationSec,
    timeFormatted: formatClimbClockDuration(first.durationSec),
    riderName: first.riderName,
    year: first.year,
    deltaSec: safeProjected - first.durationSec,
    isRecordPace: safeProjected <= first.durationSec,
    isEstimatedRank: false
  };

  // Faster than #1 all-time!
  if (safeProjected <= first.durationSec) {
    return {
      fastestRecord,
      chasingTarget: { ...fastestRecord, isRecordPace: true },
      projectedRank: 1,
      totalRanked
    };
  }

  const lastNamed = getRankedEntryAt(stats, namedCount - 1)!;

  // Within exact binary-searchable ranked entries (top 100 + tailRanks)
  if (safeProjected <= lastNamed.durationSec || namedCount >= totalRanked) {
    let lo = 0;
    let hi = namedCount - 1;
    let insertIdx = namedCount;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const entry = getRankedEntryAt(stats, mid)!;
      if (entry.durationSec >= safeProjected) {
        insertIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    if (insertIdx >= namedCount) {
      // Slower than the slowest named finisher on the all-time list: chasing final finisher
      return {
        fastestRecord,
        chasingTarget: {
          rank: lastNamed.rank,
          totalRanked,
          durationSec: lastNamed.durationSec,
          timeFormatted: formatClimbClockDuration(lastNamed.durationSec),
          riderName: lastNamed.riderName,
          year: lastNamed.year,
          deltaSec: safeProjected - lastNamed.durationSec,
          isRecordPace: false,
          isEstimatedRank: false
        },
        projectedRank: totalRanked,
        totalRanked
      };
    }

    // Immediate rider faster than or equal to projected pace is at insertIdx - 1
    const aheadIdx = Math.max(0, insertIdx - 1);
    const ahead = getRankedEntryAt(stats, aheadIdx)!;
    return {
      fastestRecord,
      chasingTarget: {
        rank: ahead.rank,
        totalRanked,
        durationSec: ahead.durationSec,
        timeFormatted: formatClimbClockDuration(ahead.durationSec),
        riderName: ahead.riderName,
        year: ahead.year,
        deltaSec: safeProjected - ahead.durationSec,
        isRecordPace: false,
        isEstimatedRank: false
      },
      projectedRank: Math.min(totalRanked, insertIdx + 1),
      totalRanked
    };
  }

  // Graceful fallback when tailRanks isn't present in a lightweight stats fixture
  const tailEst = interpolateTailTarget(stats, safeProjected, totalRanked);
  const chasingRank = Math.max(1, tailEst.rank - 1);
  return {
    fastestRecord,
    chasingTarget: {
      rank: chasingRank,
      totalRanked,
      durationSec: tailEst.chasingDurationSec,
      timeFormatted: formatClimbClockDuration(tailEst.chasingDurationSec),
      deltaSec: safeProjected - tailEst.chasingDurationSec,
      isRecordPace: false,
      isEstimatedRank: true
    },
    projectedRank: tailEst.rank,
    totalRanked
  };
}

export interface LiveClimbProjectionInput {
  isClimbing: boolean;
  baseRemainingSeconds: number;
  baseElapsedSpanSeconds: number;
  baseRemainingHikeBikeSeconds?: number;
  baseElapsedHikeBikeSeconds?: number;
  trackedElapsedSeconds: number | null;
  liveSpeedKph: number | null;
  predictedSpeedAtLocationKmh: number | null;
  empiricalStats: EmpiricalClimbStats | null | undefined;
}

/**
 * Computes live climb remaining time, full-climb projection, and all-time benchmark/chasing state.
 * Responds dynamically both to live GPS/simulator speed changes and pacing setting changes.
 */
export function buildClimbLiveChallenge(input: LiveClimbProjectionInput): ClimbLiveChallenge | null {
  const baseRem = Math.max(0, Number.isFinite(input.baseRemainingSeconds) ? input.baseRemainingSeconds : 0);

  let livePaceMultiplier = 1.0;
  if (
    input.liveSpeedKph !== null &&
    Number.isFinite(input.liveSpeedKph) &&
    input.liveSpeedKph >= 1.5 &&
    input.predictedSpeedAtLocationKmh !== null &&
    Number.isFinite(input.predictedSpeedAtLocationKmh) &&
    input.predictedSpeedAtLocationKmh >= 1.5
  ) {
    livePaceMultiplier = Math.max(
      0.40,
      Math.min(2.50, input.predictedSpeedAtLocationKmh / input.liveSpeedKph)
    );
  }

  // Pushing/hiking pitches are far less elastic than pedaling pace — damp the live speed
  // multiplier on hike-a-bike segments so riding fast on the lower approach doesn't project
  // unrealistically fast summit times over unrideable upper pitches (e.g., Koko Claims).
  const habPaceMultiplier = Math.max(0.80, Math.min(1.25, 1 + (livePaceMultiplier - 1) * 0.25));

  const remHab = Math.min(
    baseRem,
    Math.max(
      0,
      Number.isFinite(input.baseRemainingHikeBikeSeconds)
        ? (input.baseRemainingHikeBikeSeconds as number)
        : 0
    )
  );
  const remRide = Math.max(0, baseRem - remHab);
  const adjustedRemainingSeconds = Math.round(remRide * livePaceMultiplier + remHab * habPaceMultiplier);

  const elapsedSec =
    input.isClimbing &&
    input.trackedElapsedSeconds !== null &&
    Number.isFinite(input.trackedElapsedSeconds) &&
    input.trackedElapsedSeconds >= 0
      ? Math.round(input.trackedElapsedSeconds)
      : null;

  const baseSoFar = input.isClimbing ? Math.max(0, input.baseElapsedSpanSeconds) : 0;
  const elapsedHab = input.isClimbing
    ? Math.min(
        baseSoFar,
        Math.max(
          0,
          Number.isFinite(input.baseElapsedHikeBikeSeconds)
            ? (input.baseElapsedHikeBikeSeconds as number)
            : 0
        )
      )
    : 0;
  const elapsedRide = Math.max(0, baseSoFar - elapsedHab);
  const baseSoFarAdjusted = input.isClimbing
    ? Math.round(elapsedRide * livePaceMultiplier + elapsedHab * habPaceMultiplier)
    : 0;

  const projectedTotalSeconds =
    elapsedSec !== null
      ? Math.max(1, elapsedSec + adjustedRemainingSeconds)
      : Math.max(1, baseSoFarAdjusted + adjustedRemainingSeconds);

  const ranked = evaluateAllTimeClimbRank(input.empiricalStats, projectedTotalSeconds);
  if (!ranked) {
    return null;
  }

  return {
    fastestRecord: ranked.fastestRecord,
    chasingTarget: ranked.chasingTarget,
    projectedTotalSeconds,
    projectedTotalFormatted: formatClimbClockDuration(projectedTotalSeconds),
    estimatedRemainingSeconds: adjustedRemainingSeconds,
    estimatedRemainingFormatted: formatClimbClockDuration(adjustedRemainingSeconds),
    elapsedSeconds: elapsedSec,
    elapsedFormatted: elapsedSec !== null ? formatClimbClockDuration(elapsedSec) : null,
    projectedRank: ranked.projectedRank,
    totalRanked: ranked.totalRanked,
    livePaceMultiplier: Math.round(livePaceMultiplier * 100) / 100
  };
}
