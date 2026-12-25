import { TestBed } from '@angular/core/testing';
import { OsmTurnDefinition } from '../../data/models/ride-cockpit.model';
import { TurnGuidanceService } from './turn-guidance.service';

describe('Framework TurnGuidanceService', () => {
  let service: TurnGuidanceService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(TurnGuidanceService);
  });

  it('should find upcoming OSM turn via binary search on sorted turns', () => {
    const turns: OsmTurnDefinition[] = Array.from({ length: 100 }, (_, i) => ({
      mile: i + 1,
      km: (i + 1) * 1.609344,
      direction: 'right',
      deflectionDeg: 90,
      coordinates: [45, -110],
      roadName: `Trail Rd ${i + 1}`,
      junctionType: 'turn',
      branchCount: 3,
    }));

    const cue = service.computeTurnAheadFromJunctions(49.97, turns, 'km');
    expect(cue).toBeTruthy();
    expect(cue?.roadName).toBe('Trail Rd 50');
    expect(cue?.turnMile).toBe(50);
  });

  it('should still find upcoming OSM turn on unsorted turns fallback', () => {
    const turns: OsmTurnDefinition[] = [
      { mile: 20, km: 32.19, direction: 'left', deflectionDeg: -85, coordinates: [45, -110], junctionType: 'fork', branchCount: 3 },
      { mile: 5, km: 8.05, direction: 'right', deflectionDeg: 75, coordinates: [45, -110], roadName: 'Pine St', junctionType: 'turn', branchCount: 3 },
    ];
    const cue = service.computeTurnAheadFromJunctions(4.97, turns, 'km');
    expect(cue?.roadName).toBe('Pine St');
  });

  it('should use canonical 7D mile [6] in geometric fallback computeTurnAhead', () => {
    // Straight north then sharp 90-degree east turn around ~60m along track,
    // with canonical mile [6] scaled 2x relative to raw mile [4].
    const dLat = 0.00027; // ~30m north
    const dLon = 0.00040; // ~30m east at ~45 deg lat
    const track7D: [number, number, number, number, number, number, number][] = [
      [45.0, -110.0, 1000, 0.0, 0.0, 0, 0.0],
      [45.0 + dLat, -110.0, 1000, 0.03, 0.0186, 0, 0.0372],
      [45.0 + 2 * dLat, -110.0, 1000, 0.06, 0.0373, 0, 0.0746],
      [45.0 + 2 * dLat, -110.0 + dLon, 1000, 0.09, 0.0559, 0, 0.1118],
      [45.0 + 2 * dLat, -110.0 + 2 * dLon, 1000, 0.12, 0.0746, 0, 0.1492],
    ];

    const cue = service.computeTurnAhead(0.03, track7D, 'km');
    expect(cue).toBeTruthy();
    expect(cue?.direction).toBe('right');
    // Apex is near km 0.06 where canonical mile is ~0.0746 (not raw 0.0373)
    expect(cue!.turnMile).toBeGreaterThan(0.06);
  });
});
