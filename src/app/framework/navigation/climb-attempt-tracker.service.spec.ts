import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Climb } from '../../data/models/elevation.model';
import { EmpiricalClimbStats } from '../../data/models/empirical.model';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { SettingsService } from '../settings/settings.service';
import { ClimbAttemptTrackerService } from './climb-attempt-tracker.service';

const KOKO: Climb = {
  id: 'climb-13',
  name: 'Crossing Creek Pass (Koko Claims)',
  state: 'BC',
  startMile: 98.4,
  endMile: 103.9,
  startKm: 158.4,
  endKm: 167.3,
  lengthMiles: 5.5,
  lengthKm: 8.9,
  startElevationMeters: 1286,
  summitElevationMeters: 2046,
  startElevationFeet: 4219,
  summitElevationFeet: 6713,
  elevationGainMeters: 760,
  elevationGainFeet: 2493,
  avgGradePercent: 8.5,
  maxGradePercent: 30.8,
  isIconic: true
};

const KOKO_EMP: EmpiricalClimbStats = {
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
    }
  ],
  tailRanks: [
    [5400, 'Rider Three', 2024],
    [6600, 'Rider Four', 2023],
    [8200, 'Rider Five', 2022]
  ]
};

describe('Framework ClimbAttemptTrackerService', () => {
  let tracker: ClimbAttemptTrackerService;
  let empirical: EmpiricalDataService;
  let settings: SettingsService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    tracker = TestBed.inject(ClimbAttemptTrackerService);
    empirical = TestBed.inject(EmpiricalDataService);
    settings = TestBed.inject(SettingsService);
    empirical.climbs.set([KOKO_EMP]);
  });

  afterEach(() => {
    tracker.clearAll();
    localStorage.clear();
  });

  it('tracks continuous GPS climb from base to summit, saves result + rank to localStorage, and persists across reload', () => {
    const t0 = 1_780_000_000_000;
    const stepMs = 180_000; // 3 min steps
    // Total ascent ~6000s (100 min = 1h 40m -> between 5400 and 6600 -> rank #4 of 703)
    tracker.onPositionUpdate({ routeId: 'td', mile: 98.3, source: 'gps', climbs: [KOKO], timestampMs: t0 });

    const steps = 33;
    for (let i = 1; i <= steps; i++) {
      const m = 98.4 + ((104.0 - 98.4) * i) / steps;
      tracker.onPositionUpdate({
        routeId: 'td',
        mile: m,
        source: 'gps',
        climbs: [KOKO],
        timestampMs: t0 + i * stepMs
      });
    }

    expect(tracker.activeSession()).toBeNull();
    const saved = tracker.getSavedPerformance('td', 'climb-13');
    expect(saved).not.toBeNull();
    expect(saved!.attemptCount).toBe(1);
    expect(saved!.bestAttempt.rank).toBe(4);
    expect(saved!.bestAttempt.totalRanked).toBe(703);
    expect(saved!.bestAttempt.durationSec).toBeGreaterThan(5500);

    // Verify localStorage persistence survives fresh service instantiation
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const reloaded = TestBed.inject(ClimbAttemptTrackerService);
    const loadedSaved = reloaded.getSavedPerformance('td', 'climb-13');
    expect(loadedSaved).not.toBeNull();
    expect(loadedSaved!.bestAttempt.rank).toBe(4);
  });

  it('ignores manual slider or stepper teleports and does not record fake climb finishes', () => {
    const t0 = 1_780_000_000_000;
    tracker.onPositionUpdate({ routeId: 'td', mile: 98.5, source: 'gps', climbs: [KOKO], timestampMs: t0 });
    expect(tracker.activeSession()).not.toBeNull();

    // User scrubs / jumps manually past summit -> active session canceled, nothing saved
    tracker.onPositionUpdate({ routeId: 'td', mile: 105.0, source: 'manual', climbs: [KOKO], timestampMs: t0 + 100_000 });
    expect(tracker.activeSession()).toBeNull();
    expect(tracker.getSavedPerformance('td', 'climb-13')).toBeNull();
  });
});
