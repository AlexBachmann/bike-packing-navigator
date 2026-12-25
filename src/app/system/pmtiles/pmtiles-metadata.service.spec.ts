import { TestBed } from '@angular/core/testing';
import { PmtilesMetadataService } from './pmtiles-metadata.service';

describe('system PmtilesMetadataService', () => {
  it('uses exact measured fallback sizes and accepts manifest overrides', () => {
    TestBed.configureTestingModule({});
    const meta = TestBed.inject(PmtilesMetadataService);

    expect(meta.getEstimatedSizeBytes('hellenic-mountain-race-2026')).toBe(92930365);
    expect(meta.getEstimatedSizeBytes('tour-divide-2025')).toBe(113161920);
    expect(meta.getEstimatedSizeBytes('arizona-trail-300')).toBe(20555757);

    meta.registerRouteSizes([
      {
        id: 'custom-route',
        name: 'Custom',
        shortName: 'C',
        startLocation: 'A',
        endLocation: 'B',
        totalDistanceMiles: 100,
        totalDistanceKm: 160,
        elevationGainFt: 1000,
        elevationGainM: 300,
        iconicCheckpoints: [],
        description: '',
        startCoordinates: [0, 0],
        bounds: [[0, 0], [1, 1]],
        pmtilesSizeBytes: 12345678,
        pmtilesSections: [
          { sectionId: '1', name: 'S1', filename: 's1.pmtiles', sizeBytes: 6000000 },
          { sectionId: '2', name: 'S2', filename: 's2.pmtiles', sizeBytes: 6345678 }
        ]
      }
    ]);

    expect(meta.getEstimatedSizeBytes('custom-route')).toBe(12345678);
    expect(meta.hasSections('custom-route')).toBe(true);
    expect(meta.getRouteSections('custom-route').length).toBe(2);
  });
});
