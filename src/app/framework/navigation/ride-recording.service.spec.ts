import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BreadcrumbPoint } from '../../data/models/ride-cockpit.model';
import { RideRecordingDbService } from '../../system/storage/ride-recording-db.service';
import { RideRecordingService } from './ride-recording.service';

describe('Framework RideRecordingService', () => {
  let service: RideRecordingService;
  let dbMock: {
    appendPoint: ReturnType<typeof vi.fn>;
    getPoints: ReturnType<typeof vi.fn>;
    clearRoute: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    dbMock = {
      appendPoint: vi.fn().mockResolvedValue(undefined),
      getPoints: vi.fn().mockResolvedValue([]),
      clearRoute: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        RideRecordingService,
        { provide: RideRecordingDbService, useValue: dbMock },
      ],
    });
    service = TestBed.inject(RideRecordingService);
  });

  it('should start, record points, compute distance & elevation gain, pause, export GPX, and clear', async () => {
    service.start('tour-divide');
    expect(service.isRecording()).toBe(true);
    expect(service.activeRouteId()).toBe('tour-divide');

    await service.recordPoint('tour-divide', 45.0, -110.0, 1500, 1000);
    await service.recordPoint('tour-divide', 45.009, -110.0, 1560, 2000);
    await service.recordPoint('tour-divide', 45.018, -110.0, 1540, 3000); // descent ignored in gain

    expect(service.points().length).toBe(3);
    expect(service.recordedDistanceKm()).toBeGreaterThan(1.9);
    expect(service.recordedDistanceKm()).toBeLessThan(2.1);
    expect(service.recordedElevationGainM()).toBe(60);
    expect(dbMock.appendPoint).toHaveBeenCalledTimes(3);

    service.pause();
    expect(service.isRecording()).toBe(false);

    const gpx = service.exportGpx('Test Ride');
    expect(gpx).toContain('<gpx');
    expect(gpx).toContain('Test Ride');
    expect(gpx).toContain('<trkpt lat="45.000000" lon="-110.000000">');
    expect(gpx).toContain('<ele>1560');

    await service.clear('tour-divide');
    expect(service.points()).toEqual([]);
    expect(dbMock.clearRoute).toHaveBeenCalledWith('tour-divide');
  });

  it('should load persisted points for a route from RideRecordingDbService', async () => {
    const saved: BreadcrumbPoint[] = [
      { lat: 44.5, lon: -109.5, ele: 1200, timestamp: 100 },
      { lat: 44.51, lon: -109.5, ele: 1245, timestamp: 200 },
    ];
    dbMock.getPoints.mockResolvedValueOnce(saved);

    const loaded = await service.loadRoute('route-x');
    expect(loaded).toEqual(saved);
    expect(service.activeRouteId()).toBe('route-x');
    expect(service.recordedElevationGainM()).toBe(45);
  });

  it('should ignore invalid coordinates or empty routeId', async () => {
    service.start('r1');
    await service.recordPoint('', 45, -110, 1000);
    await service.recordPoint('r1', NaN, -110, 1000);
    expect(service.points()).toEqual([]);
    expect(dbMock.appendPoint).not.toHaveBeenCalled();
  });
});
