import { TestBed } from '@angular/core/testing';
import { TerrainProfileService } from './terrain-profile.service';
import { PacingSimulationService } from './pacing-simulation.service';
import { EtaPhysicsService } from './eta-physics.service';
import { RouteSegment } from '../../data/models/physics.model';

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
});
