import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { GeolocationAdapterService } from '../../system/sensors/geolocation-adapter.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { GeolocationService } from './geolocation.service';

describe('Framework GeolocationService', () => {
  let service: GeolocationService;
  let geoAdapterMock: { isSupported: ReturnType<typeof vi.fn>; getCurrentPosition: ReturnType<typeof vi.fn> };

  const makePos = (overrides: Partial<GeolocationCoordinates> & { timestamp?: number } = {}): GeolocationPosition => ({
    timestamp: overrides.timestamp ?? 10000,
    coords: {
      latitude: overrides.latitude ?? 45.0,
      longitude: overrides.longitude ?? -110.0,
      accuracy: overrides.accuracy ?? 5,
      altitude: null,
      altitudeAccuracy: null,
      heading: overrides.heading ?? null,
      speed: overrides.speed !== undefined ? overrides.speed : null,
      toJSON: () => ({}),
    },
    toJSON: () => ({}),
  });

  beforeEach(() => {
    geoAdapterMock = {
      isSupported: vi.fn(() => true),
      getCurrentPosition: vi.fn(() => new Promise<GeolocationPosition>(() => {})),
    };

    TestBed.configureTestingModule({
      providers: [
        GeolocationService,
        { provide: GeolocationAdapterService, useValue: geoAdapterMock },
        {
          provide: RouteDataService,
          useValue: {
            trackPoints: signal([]),
            guidanceTrackPoints: signal([]),
            projectOntoRoute: vi.fn(() => ({
              isOffRoute: false,
              projectedRouteMile: 12.5,
              projectedRouteKm: 20.1,
              distanceKm: 0.01,
              distanceMiles: 0.006,
              nearestMile: 12.5,
              nearestPoint: [45.0, -110.0],
            })),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            activeTab: signal('waypoints'),
          },
        },
      ],
    });
    service = TestBed.inject(GeolocationService);
  });

  afterEach(() => {
    service.stopTracking();
  });

  it('should support multiple onLocationUpdate listeners', () => {
    const a = vi.fn();
    const b = vi.fn();
    const unsubA = service.onLocationUpdate(a);
    service.onLocationUpdate(b);

    service.simulateGpsLocation(45.0, -110.0);
    expect(a).toHaveBeenCalledWith(12.5);
    expect(b).toHaveBeenCalledWith(12.5);

    unsubA();
    service.simulateGpsLocation(45.0, -110.0);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it('should accept one-shot requestCurrentPosition even when tracking is disabled', async () => {
    geoAdapterMock.getCurrentPosition.mockResolvedValue(makePos({ latitude: 45.2, longitude: -110.1, speed: 5 }));

    expect(service.isTracking()).toBe(false);
    await service.requestCurrentPosition();

    expect(service.gpsState().latitude).toBe(45.2);
    expect(service.gpsState().speedKph).toBeCloseTo(18, 3);
    expect(service.gpsState().loading).toBe(false);
  });

  it('should prefer valid hardware Doppler speed over haversine calculation', () => {
    service.startTracking();
    service.handleLocationSuccess(makePos({ latitude: 45.0, longitude: -110.0, timestamp: 10000, speed: 0 }));
    service.handleLocationSuccess(makePos({ latitude: 45.001, longitude: -110.0, timestamp: 11000, speed: 6 }));

    expect(service.gpsState().speedKph).toBeCloseTo(21.6, 3);
  });

  it('should use active frequency in timeout error message', () => {
    service.startTracking(15);
    service.handleLocationError({
      code: 3,
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
      message: 'timeout',
    } as GeolocationPositionError, false);

    expect(service.currentError()).toContain('15 seconds');
  });
});
