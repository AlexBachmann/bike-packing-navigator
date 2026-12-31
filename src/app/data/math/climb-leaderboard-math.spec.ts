import { describe, expect, it } from 'vitest';
import type { EmpiricalClimbStats } from '../models/empirical.model';
import {
  buildClimbLiveChallenge,
  evaluateAllTimeClimbRank,
  formatClimbClockDuration
} from './climb-leaderboard-math';

const SAMPLE_STATS: EmpiricalClimbStats = {
  climbId: 'climb-13',
  validAttempts: 703,
  durationSecP10: 6625,
  durationSecP50: 9602,
  durationSecP90: 36977,
  singlespeedP50Sec: null,
  midClimbStopPct: 33.3,
  arrivalHourHistogram: new Array(24).fill(0),
  leaderboard: [
    {
      rank: 1,
      name: 'Svein Tuft',
      slug: 'Svein_Tuft',
      year: 2025,
      category: 'Grand Depart',
      durationSec: 4310,
      avgSpeedKmh: 7.45,
      vamMetersPerHour: 635,
      uncertaintySec: 900
    },
    {
      rank: 2,
      name: 'Jens Van Roost',
      slug: 'Jens_Van_Roost',
      year: 2025,
      category: 'Grand Depart',
      durationSec: 4545,
      avgSpeedKmh: 7.06,
      vamMetersPerHour: 602,
      uncertaintySec: 900
    },
    {
      rank: 3,
      name: 'Michael Tobin',
      slug: 'Michael_Tobin',
      year: 2023,
      category: 'Grand Depart',
      durationSec: 4832,
      avgSpeedKmh: 6.64,
      vamMetersPerHour: 566,
      uncertaintySec: 600
    }
  ],
  tailRanks: [
    [5400, 'Rider Four', 2024],
    [6200, 'Rider Five', 2022],
    [7200, 'Rider Six', 2021],
    [8500, 'Rider Seven', 2020]
  ]
};

describe('climb-leaderboard-math', () => {
  it('formats climb durations in H:MM:SS or M:SS', () => {
    expect(formatClimbClockDuration(4310)).toBe('1:11:50');
    expect(formatClimbClockDuration(755)).toBe('12:35');
  });

  it('finds #1 record and shifts chasing target when pace speeds up or slows down', () => {
    // Slower pace (~7500s): faster than #7 (8500), slower than #6 (7200) -> chasing #6
    const slow = evaluateAllTimeClimbRank(SAMPLE_STATS, 7500)!;
    expect(slow.fastestRecord.rank).toBe(1);
    expect(slow.fastestRecord.riderName).toBe('Svein Tuft');
    expect(slow.fastestRecord.timeFormatted).toBe('1:11:50');
    expect(slow.chasingTarget.rank).toBe(6);
    expect(slow.chasingTarget.riderName).toBe('Rider Six');
    expect(slow.chasingTarget.timeFormatted).toBe('2:00:00');
    expect(slow.projectedRank).toBe(7);

    // Faster pace (~5000s): between #3 (4832) and #4 (5400) -> chasing #3 Michael Tobin
    const fast = evaluateAllTimeClimbRank(SAMPLE_STATS, 5000)!;
    expect(fast.chasingTarget.rank).toBe(3);
    expect(fast.chasingTarget.riderName).toBe('Michael Tobin');
    expect(fast.projectedRank).toBe(4);

    // Faster than #1 all-time
    const record = evaluateAllTimeClimbRank(SAMPLE_STATS, 4100)!;
    expect(record.projectedRank).toBe(1);
    expect(record.chasingTarget.isRecordPace).toBe(true);
    expect(record.chasingTarget.deltaSec).toBe(-210);
  });

  it('scales remaining time and chased rank dynamically when live speed changes', () => {
    // Slow current live speed (5 km/h vs 10 km/h predicted) -> 2x remaining time
    const slowerChallenge = buildClimbLiveChallenge({
      isClimbing: true,
      baseRemainingSeconds: 3000,
      baseElapsedSpanSeconds: 1000,
      trackedElapsedSeconds: 1200,
      liveSpeedKph: 5.0,
      predictedSpeedAtLocationKmh: 10.0,
      empiricalStats: SAMPLE_STATS
    })!;

    // Fast current live speed (12 km/h vs 10 km/h predicted)
    const fasterChallenge = buildClimbLiveChallenge({
      isClimbing: true,
      baseRemainingSeconds: 3000,
      baseElapsedSpanSeconds: 1000,
      trackedElapsedSeconds: 1200,
      liveSpeedKph: 12.0,
      predictedSpeedAtLocationKmh: 10.0,
      empiricalStats: SAMPLE_STATS
    })!;

    expect(slowerChallenge.projectedTotalSeconds).toBe(7200);
    expect(fasterChallenge.projectedTotalSeconds).toBe(3700);
    expect(slowerChallenge.chasingTarget.rank).toBeGreaterThan(fasterChallenge.chasingTarget.rank);
  });

  it('damps live speed multiplier on hike-a-bike remaining segments so fast approaches stay realistic', () => {
    // Lower approach rode at 2x predicted speed (livePaceMultiplier = 0.50),
    // but 5000s of remaining time is unrideable hike-a-bike (habPaceMultiplier = 1 + (0.5-1)*0.25 = 0.875)
    const habAware = buildClimbLiveChallenge({
      isClimbing: true,
      baseRemainingSeconds: 6000,
      baseElapsedSpanSeconds: 1200,
      baseRemainingHikeBikeSeconds: 5000,
      baseElapsedHikeBikeSeconds: 0,
      trackedElapsedSeconds: 600,
      liveSpeedKph: 16.0,
      predictedSpeedAtLocationKmh: 8.0,
      empiricalStats: SAMPLE_STATS
    })!;

    // Rideable portion: 1000 * 0.5 = 500s; HAB portion: 5000 * 0.875 = 4375s -> 4875s remaining (vs 3000s undamped)
    expect(habAware.estimatedRemainingSeconds).toBe(4875);
    expect(habAware.projectedTotalSeconds).toBe(5475);
  });
});
