import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { EmpiricalDataService } from './empirical-data.service';
import { RouteEmpiricalBundle } from '../../data/models/empirical.model';

const SAMPLE_BUNDLE: RouteEmpiricalBundle = {
  physicsModel: {
    version: 1,
    sampleRiders: 1200,
    yearsCovered: [2016, 2026],
    effortByGrade: [{ gradePct: 0, powerMultiplier: 1, sampleCount: 100 }],
    fatigueByDay: [{ day: 1, powerMultiplier: 1, iqr: [0.9, 1.1] }],
    altitudeFactor: [{ elevationM: 1500, freshMultiplier: 1, acclimatizedMultiplier: 1 }],
    nightMultiplier: { paved: 0.95, gravel: 0.9, roughSingletrack: 0.85, steepDescent: 0.8 }
  },
  segments: {
    binSizeKm: 1.0,
    segments: [[0, 1, 0.015, 1.0, 0.0, 0.0, null, null, 0.1, 1.0, 50]]
  },
  stops: { bivvyClusters: [], townTax: [], hiddenCandidates: [] },
  hazards: {
    scratchBinSizeKm: 25,
    scratchCountsByBin: [1, 2],
    scratchHotspots: [],
    navigationTraps: [],
    historicalReroutes: []
  },
  cohorts: { checkpoints: [], archetypes: [] },
  climbs: [
    {
      climbId: 'climb-13',
      validAttempts: 50,
      durationSecP10: 3200,
      durationSecP50: 4500,
      durationSecP90: 6200,
      singlespeedP50Sec: 5100,
      midClimbStopPct: 12.5,
      arrivalHourHistogram: new Array(24).fill(0),
      leaderboard: []
    }
  ],
  ghostIndex: {
    ghosts: [
      {
        id: '2026-Victor_Bosoni',
        label: 'Victor Bosoni (2026)',
        kind: 'rider',
        year: 2026,
        category: 'Grand Depart Men',
        finishSeconds: 981420,
        runPct: 70.2,
        file: 'ghosts/2026-Victor_Bosoni.json'
      }
    ]
  }
};

describe('EmpiricalDataService', () => {
  let service: EmpiricalDataService;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [EmpiricalDataService] });
    service = TestBed.inject(EmpiricalDataService);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('starts empty and populates computed signals when bundle is applied', () => {
    expect(service.hasEmpiricalData()).toBe(false);
    expect(service.climbStatsById().size).toBe(0);

    service.applyBundle(SAMPLE_BUNDLE, 'tour-divide-2025');
    expect(service.hasEmpiricalData()).toBe(true);
    expect(service.climbStatsById().get('climb-13')?.validAttempts).toBe(50);

    service.clear();
    expect(service.hasEmpiricalData()).toBe(false);
    expect(service.revision()).toBeGreaterThan(1);
  });

  it('returns null gracefully on 404 without issuing extra requests', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const result = await service.loadForRoute('colorado-trail');
    expect(result).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(service.hasEmpiricalData()).toBe(false);
  });

  it('loads full bundle and caches lazy ghost tracks', async () => {
    const mockFetch = vi.fn(async (url: string) => {
      if (url.endsWith('physics-model.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.physicsModel };
      if (url.endsWith('segments.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.segments };
      if (url.endsWith('stops.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.stops };
      if (url.endsWith('hazards.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.hazards };
      if (url.endsWith('cohorts.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.cohorts };
      if (url.endsWith('climbs.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.climbs };
      if (url.endsWith('ghosts/index.json')) return { ok: true, json: async () => SAMPLE_BUNDLE.ghostIndex };
      if (url.endsWith('2026-Victor_Bosoni.json')) {
        return {
          ok: true,
          json: async () => ({ id: '2026-Victor_Bosoni', label: 'Victor Bosoni (2026)', samples: [[0, 0, 0], [3600, 22, 0]] })
        };
      }
      return { ok: false, status: 404 };
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const bundle = await service.loadForRoute('tour-divide-2025');
    expect(bundle).not.toBeNull();
    expect(service.hasEmpiricalData()).toBe(true);

    const callsBeforeGhost = mockFetch.mock.calls.length;
    const g1 = await service.loadGhostTrack('tour-divide-2025', '2026-Victor_Bosoni');
    const g2 = await service.loadGhostTrack('tour-divide-2025', '2026-Victor_Bosoni');
    expect(g1?.samples.length).toBe(2);
    expect(g2).toBe(g1);
    expect(mockFetch.mock.calls.length).toBe(callsBeforeGhost + 1);
  });
});
