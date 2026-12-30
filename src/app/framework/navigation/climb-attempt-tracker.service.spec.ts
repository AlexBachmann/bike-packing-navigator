import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Climb } from '../../data/models/elevation.model';
import { EmpiricalClimbStats } from '../../data/models/empirical.model';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { TerrainProfileService } from '../physics/terrain-profile.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { ClimbAttemptTrackerService } from './climb-attempt-tracker.service';
import { GpsSimulatorService } from './gps-simulator.service';
import { RiderTelemetryService } from './rider-telemetry.service';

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

  it('completes a continuous Power-mode climb under accelerated timeScale and records simulated telemetry + saved rank', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    const simTracker = TestBed.inject(ClimbAttemptTrackerService);
    const simEmpirical = TestBed.inject(EmpiricalDataService);
    const simSettings = TestBed.inject(SettingsService);
    const simTerrain = TestBed.inject(TerrainProfileService);
    const simEta = TestBed.inject(EtaPhysicsService);
    const simRoute = TestBed.inject(RouteDataService);
    const sim = TestBed.inject(GpsSimulatorService);
    const telemetry = TestBed.inject(RiderTelemetryService);

    simEmpirical.climbs.set([KOKO_EMP]);
    simSettings.setPower(150);
    simSettings.setRiderWeight(75);
    simSettings.setBikeWeight(15);
    simSettings.setWaterCapacity(0);
    simSettings.setSelectedRouteKey('td');

    const pts: [number, number, number, number, number][] = [
      [49.5, -114.8, 1286, 158.0, 98.1766],
      [49.52, -114.8, 1286, 158.36, 98.4],
      [49.58, -114.8, 2046, 167.21, 103.9],
      [49.62, -114.8, 1950, 175.0, 108.74]
    ];
    simRoute.activeRouteId.set('td');
    simRoute.totalMilesSignal.set(108.74);
    simRoute.trackPoints.set(pts);
    simRoute.climbs.set([KOKO]);
    simTerrain.setTrackPoints(pts);
    simTerrain.setSurfaceIntervals([[158, 175, 'track', 'gravel', 'grade2']]);
    simEta.invalidateCache();

    // Verify matching power simulator speed equals predicted plan speed (no false speedup at 150W)
    const speedAt150 = simEta.getPredictedSpeedAtMileWithPowerKmh(99.5, 150);
    const predicted150 = simEta.getPredictedSpeedAtMileKmh(99.5);
    const speedAt250 = simEta.getPredictedSpeedAtMileWithPowerKmh(99.5, 250);
    expect(speedAt150).toBeCloseTo(predicted150, 2);
    expect(speedAt250).toBeGreaterThan(speedAt150);

    const unsub = sim.onSimulatedStep((step) => {
      simTracker.onPositionUpdate({
        routeId: 'td',
        mile: step.mile,
        source: 'simulator',
        climbs: [KOKO],
        timestampMs: step.clockMs
      });
    });

    // Jump manually to base, then simulate 150W at 128x time speed
    simTracker.onPositionUpdate({ routeId: 'td', mile: 98.35, source: 'manual', climbs: [KOKO] });
    sim.setMode('power');
    sim.setPower(150);
    sim.setTimeScale(128);
    sim.seek(98.35);
    sim.start(undefined, pts, 60_000);

    // Drive simulated real ticks until summiting Koko Claims (65 real seconds @ 128x ≈ 2.3 sim hours)
    for (let s = 0; s < 120; s++) {
      if (sim.simulatedMile() >= 104.2) break;
      sim.tick(1);
    }
    sim.stop();
    unsub();

    expect(sim.simulatedMile()).toBeGreaterThanOrEqual(103.9);
    const saved = simTracker.getSavedPerformance('td', 'climb-13');
    expect(saved).not.toBeNull();
    expect(saved!.bestAttempt.durationSec).toBeGreaterThan(2000);
    expect(saved!.bestAttempt.rank).not.toBeNull();
    expect(saved!.bestAttempt.simulated).toBe(true);
    expect(telemetry.simulatedPoints().length).toBeGreaterThan(20);

    sim.reset();
    expect(telemetry.simulatedPoints().length).toBe(0);
    simTracker.clearAll();
  });
});
