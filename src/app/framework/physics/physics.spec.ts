import { TestBed } from '@angular/core/testing';
import { CyclingPhysicsEngine } from './cycling-physics.engine';
import { TerrainProfileService } from './terrain-profile.service';
import { PacingSimulationService } from './pacing-simulation.service';
import { EtaPhysicsService } from './eta-physics.service';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { SettingsService } from '../settings/settings.service';
import { RouteEmpiricalBundle } from '../../data/models/empirical.model';
import { RouteSegment } from '../../data/models/physics.model';
import { WET_MUD_CRR_MULTIPLIER, barometricAirDensity } from '../../data/math/physics-constants';

describe('framework physics services', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('returns 0 elevation on empty track (no fake 1400m default)', () => {
    const terrain = TestBed.inject(TerrainProfileService);
    expect(terrain.getElevationAtKm(10)).toBe(0);
    expect(terrain.getElevationWithCursor([], 10, 0)).toEqual({ ele: 0, nextIdx: 0 });
  });

  it('picks the nearer neighboring interval when km falls in a surface gap', () => {
    const terrain = TestBed.inject(TerrainProfileService);
    terrain.setSurfaceIntervals([
      [0, 10, 'primary', 'asphalt', 'grade1'],
      [30, 40, 'track', 'dirt', 'grade4']
    ]);

    // km=12 is closer to [0, 10] (dist=2) than [30, 40] (dist=18)
    expect(terrain.getSurfaceAtKm(12).surface).toBe('asphalt');
    // km=27 is closer to [30, 40] (dist=3) than [0, 10] (dist=17)
    expect(terrain.getSurfaceAtKm(27).surface).toBe('dirt');
  });

  it('applies wet-mud Crr multiplier only on mud-susceptible surfaces when wet', () => {
    const terrain = TestBed.inject(TerrainProfileService);
    const dryDirt = terrain.getCrr('dirt', 'grade2', 'track');
    const wetDirtRain = terrain.getWetAdjustedCrr('dirt', 'grade2', 'track', 1.2, 0.1);
    const wetDirtSoil = terrain.getWetAdjustedCrr('dirt', 'grade2', 'track', 0, 0.40);
    const dryDirtLightRain = terrain.getWetAdjustedCrr('dirt', 'grade2', 'track', 0.3, 0.2);

    expect(wetDirtRain).toBeCloseTo(dryDirt * WET_MUD_CRR_MULTIPLIER, 3);
    expect(wetDirtSoil).toBeCloseTo(dryDirt * WET_MUD_CRR_MULTIPLIER, 3);
    expect(dryDirtLightRain).toBe(dryDirt);

    const dryAsphalt = terrain.getCrr('asphalt', 'grade1', 'primary');
    const wetAsphalt = terrain.getWetAdjustedCrr('asphalt', 'grade1', 'primary', 5.0, 0.8);
    expect(wetAsphalt).toBe(dryAsphalt);
  });

  it('precomputes 500 m moving-average smoothing to damp elevation spikes', () => {
    const terrain = TestBed.inject(TerrainProfileService);
    const pts: [number, number, number, number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      const km = i * 0.1;
      const ele = i === 10 ? 1500 : 1000; // single +500 m spike at km=1.0
      pts.push([40, -105 + i * 0.001, ele, km, km * 0.621371]);
    }
    terrain.setTrackPoints(pts);

    const rawAtSpike = terrain.getElevationAtKm(1.0);
    const smoothedAtSpike = terrain.getSmoothedElevationAtKm(1.0);
    expect(rawAtSpike).toBe(1500);
    // 5-point window [0.8, 0.9, 1.0, 1.1, 1.2] => average = (4000 + 1500) / 5 = 1100
    expect(smoothedAtSpike).toBeLessThan(1200);
    expect(smoothedAtSpike).toBeGreaterThan(1000);
  });

  it('models headwind, extreme tailwind via bisection, and barometric air density accurately', () => {
    const engine = TestBed.inject(CyclingPhysicsEngine);

    const calm = engine.solveRidingSpeed(180, 0, 0.006, 85);
    const headwind = engine.solveRidingSpeed(180, 0, 0.006, 85, undefined, undefined, undefined, 8);
    const tailwind = engine.solveRidingSpeed(180, 0, 0.006, 85, undefined, undefined, undefined, -8);
    const galeTailwind = engine.solveRidingSpeed(120, 0, 0.006, 85, undefined, undefined, undefined, -25);

    expect(headwind).toBeLessThan(calm);
    expect(tailwind).toBeGreaterThan(calm);
    expect(Number.isFinite(galeTailwind)).toBe(true);
    expect(galeTailwind).toBeGreaterThan(tailwind);

    // Round-trip consistency with powerNeededForSpeed
    const needed = engine.powerNeededForSpeed(headwind, 0, 0.006, 85, undefined, undefined, undefined, 8);
    expect(needed).toBeCloseTo(180, 0);

    // Higher elevation => lower rho => faster flat-ground speed at same power
    const seaSpeed = engine.solveRidingSpeed(200, 0, 0.0055, 85, undefined, undefined, undefined, 0, 0);
    const alpineSpeed = engine.solveRidingSpeed(200, 0, 0.0055, 85, undefined, undefined, undefined, 0, 3500);
    expect(barometricAirDensity(3500)).toBeLessThan(barometricAirDensity(0));
    expect(alpineSpeed).toBeGreaterThan(seaSpeed);
  });

  it('applies heat derating and fatigue drift with expected thresholds and floors', () => {
    const engine = TestBed.inject(CyclingPhysicsEngine);

    expect(engine.applyHeatDerating(200)).toBe(200);
    expect(engine.applyHeatDerating(200, 28)).toBe(200);
    expect(engine.applyHeatDerating(200, 33)).toBeCloseTo(180, 5);
    expect(engine.applyHeatDerating(200, 50)).toBeCloseTo(140, 5); // 0.70x floor

    expect(engine.applyFatigueDrift(200, 2)).toBe(200);
    expect(engine.applyFatigueDrift(200, 4)).toBe(200);
    expect(engine.applyFatigueDrift(200, 14)).toBeCloseTo(184, 5);
    expect(engine.applyFatigueDrift(200, 60)).toBeCloseTo(150, 5); // 0.75x floor
  });

  it('returns 0 in queryCumulativeSeconds when routeKm <= segments[0].startKm and skips past-end simulation', () => {
    const pacing = TestBed.inject(PacingSimulationService);
    const terrain = TestBed.inject(TerrainProfileService);

    const segs: RouteSegment[] = [
      {
        index: 0,
        startKm: 10,
        endKm: 10.05,
        lengthMeters: 50,
        startElevationM: 1000,
        endElevationM: 1000,
        grade: 0,
        roadClass: 'track',
        surface: 'gravel',
        tracktype: 'grade2',
        crr: 0.016,
        mode: 'riding',
        effectivePowerWatts: 150,
        speedKmh: 18,
        durationSeconds: 10,
        climbSurgeElapsedSec: 0,
        inCooloff: false,
        cooloffElapsedSec: 0,
        cumulativeDistanceKm: 0.05,
        cumulativeSeconds: 10
      }
    ];

    expect(pacing.queryCumulativeSeconds(segs, 5)).toBe(0);
    expect(pacing.queryCumulativeSeconds(segs, 10)).toBe(0);

    terrain.setTrackPoints([
      [40, -105, 1000, 0, 0],
      [40.1, -105.1, 1000, 10, 6.21]
    ]);
    expect(pacing.simulateSegments(10, 5)).toEqual([]);
    expect(pacing.simulateSegments(12, 5)).toEqual([]);
  });

  it('re-simulates in ensureCacheCovered when requested range extends past cached segments', () => {
    const eta = TestBed.inject(EtaPhysicsService);
    eta.setTrackPoints([
      [40, -105, 1000, 0, 0],
      [40.5, -105.5, 1000, 60, 37.28]
    ]);
    eta.setSurfaceIntervals([[0, 60, 'track', 'gravel', 'grade2']]);

    eta.simulateSegments(0, 10);
    const simSpy = vi.spyOn(eta, 'simulateSegments');
    eta.ensureCacheCovered(0, 30);
    expect(simSpy).toHaveBeenCalledTimes(1);
    eta.invalidateCache();
  });

  it('integrates registered weather lookup and pace calibration factor in EtaPhysicsService', () => {
    const eta = TestBed.inject(EtaPhysicsService);
    const settings = TestBed.inject(SettingsService);
    settings.setPaceMode('power');
    settings.setPaceCalibrationFactor(1.0);

    eta.setTrackPoints([
      [40.0, -105.0, 1500, 0, 0],
      [40.0, -104.88, 1500, 10, 6.2137]
    ]);
    eta.setSurfaceIntervals([[0, 10, 'track', 'dirt', 'grade2']]);

    eta.registerWeatherLookup(null);
    const dryEta = eta.calculateEtaSeconds(0, 5);

    eta.registerWeatherLookup(() => ({
      headwindMs: 6,
      rainMmH: 2.0,
      soilMoisture: 0.45,
      apparentTempC: 36
    }));
    const harshEta = eta.calculateEtaSeconds(0, 5);
    expect(harshEta).toBeGreaterThan(dryEta);

    // Faster pace calibration lowers ETA
    settings.setPaceCalibrationFactor(1.2);
    const calibratedEta = eta.calculateEtaSeconds(0, 5);
    expect(calibratedEta).toBeLessThan(harshEta);

    eta.registerWeatherLookup(null);
    eta.invalidateCache();
  });

  it('applies empirical calibration: forced hike-a-bike, grade-variable effort, and wet vulnerability', () => {
    const eta = TestBed.inject(EtaPhysicsService);
    const settings = TestBed.inject(SettingsService);
    const empirical = TestBed.inject(EmpiricalDataService);

    settings.setPaceMode('power');
    settings.setPower(160);
    settings.setUseEmpiricalCalibration(true);

    // 4 km steady 6% climb (240 m gain)
    eta.setTrackPoints([
      [40.0, -105.0, 1500, 0, 0],
      [40.036, -105.0, 1740, 4, 2.4855]
    ]);
    eta.setSurfaceIntervals([[0, 4, 'track', 'gravel', 'grade2']]);

    empirical.clear();
    const baselineSegs = eta.simulateSegments(0, 4);
    const baselineEta = eta.calculateEtaSeconds(0, 2.4);

    const bundle: RouteEmpiricalBundle = {
      physicsModel: {
        version: 1,
        sampleRiders: 500,
        yearsCovered: [2016, 2026],
        effortByGrade: [
          { gradePct: 0, powerMultiplier: 1.0, sampleCount: 100 },
          { gradePct: 6, powerMultiplier: 1.25, sampleCount: 100 }
        ],
        fatigueByDay: [{ day: 1, powerMultiplier: 1.0, iqr: [0.9, 1.1] }],
        altitudeFactor: [{ elevationM: 1500, freshMultiplier: 1.0, acclimatizedMultiplier: 1.0 }],
        nightMultiplier: { paved: 0.95, gravel: 0.9, roughSingletrack: 0.85, steepDescent: 0.8 }
      },
      segments: {
        binSizeKm: 1.0,
        segments: [
          [0, 1, 0.016, 1.0, 0.0, 0.0, null, null, 0.05, null, 50],
          [1, 2, 0.016, 1.0, 0.0, 0.0, null, null, 0.05, null, 50],
          [2, 3, 0.045, 0.5, 0.85, 0.72, 3.1, null, 0.65, null, 50],
          [3, 4, 0.045, 0.5, 0.85, 0.72, 3.1, null, 0.65, null, 50]
        ]
      },
      stops: { bivvyClusters: [], townTax: [], hiddenCandidates: [] },
      hazards: { scratchBinSizeKm: 25, scratchCountsByBin: [], scratchHotspots: [], navigationTraps: [], historicalReroutes: [] },
      cohorts: { checkpoints: [], archetypes: [] },
      climbs: [],
      ghostIndex: { ghosts: [] }
    };

    empirical.applyBundle(bundle, 'test-route');
    const empSegs = eta.simulateSegments(0, 4);

    // Variable wattage on the 6% rideable section (0.5 km): boosted above baseline 160 W
    expect(empSegs[10].effectivePowerWatts).toBeGreaterThan(baselineSegs[10].effectivePowerWatts);
    // Forced hike-a-bike on unridable Koko-Claims-like section (km 2.5): mode hike_a_bike & speed <= 3.1 km/h
    const habSeg = empSegs.find((s) => s.startKm >= 2.5)!;
    expect(habSeg.mode).toBe('hike_a_bike');
    expect(habSeg.speedKmh).toBeLessThanOrEqual(3.2);

    // Disabling toggle restores exact pure-physics ETA
    settings.setUseEmpiricalCalibration(false);
    const disabledEta = eta.calculateEtaSeconds(0, 2.4);
    expect(disabledEta).toBeCloseTo(baselineEta, 1);

    // Wet weather increases Crr on high-vulnerability segment
    settings.setUseEmpiricalCalibration(true);
    eta.registerWeatherLookup(() => ({ rainMmH: 3.0, soilMoisture: 0.5 }));
    const wetSegs = eta.simulateSegments(0, 4);
    expect(wetSegs[55].crr).toBeGreaterThan(empSegs[55].crr);

    eta.registerWeatherLookup(null);
    empirical.clear();
    eta.invalidateCache();
  });
});
