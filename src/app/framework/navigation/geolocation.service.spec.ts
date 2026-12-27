import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { GeolocationAdapterService } from '../../system/sensors/geolocation-adapter.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { RouteDataService } from '../route/route-data.service';
import { SettingsService } from '../settings/settings.service';
import { GeolocationService } from './geolocation.service';
import { RideRecordingService } from './ride-recording.service';

describe('Framework GeolocationService', () => {
  let service: GeolocationService;
  let geoAdapterMock: { isSupported: ReturnType<typeof vi.fn>; getCurrentPosition: ReturnType<typeof vi.fn> };
  let activeTabSig: ReturnType<typeof signal<string>>;
  let batterySaverGpsSig: ReturnType<typeof signal<boolean>>;
  let paceModeSig: ReturnType<typeof signal<string>>;
  let paceCalibrationFactorSig: ReturnType<typeof signal<number>>;
  let setPaceCalibrationFactorSpy: ReturnType<typeof vi.fn>;
  let isRecordingSig: ReturnType<typeof signal<boolean>>;
  let recordPointSpy: ReturnType<typeof vi.fn>;

  const makePos = (overrides: Partial<GeolocationCoordinates> & { timestamp?: number } = {}): GeolocationPosition => ({
    timestamp: overrides.timestamp ?? 10000,
    coords: {
      latitude: overrides.latitude ?? 45.0,
      longitude: overrides.longitude ?? -110.0,
      accuracy: overrides.accuracy ?? 5,
      altitude: overrides.altitude ?? null,
      altitudeAccuracy: null,
      heading: overrides.heading ?? null,
      speed: overrides.speed !== undefined ? overrides.speed : null,
      toJSON: () => ({}),
    },
    toJSON: () => ({}),
  });

  beforeEach(() => {
    activeTabSig = signal('waypoints');
    batterySaverGpsSig = signal(false);
    paceModeSig = signal('power');
    paceCalibrationFactorSig = signal(1.0);
    setPaceCalibrationFactorSpy = vi.fn((v: number) => paceCalibrationFactorSig.set(v));
    isRecordingSig = signal(false);
    recordPointSpy = vi.fn().mockResolvedValue(undefined);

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
            activeRouteId: signal('route-1'),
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
            activeTab: activeTabSig,
            batterySaverGps: batterySaverGpsSig,
            paceMode: paceModeSig,
            paceCalibrationFactor: paceCalibrationFactorSig,
            setPaceCalibrationFactor: setPaceCalibrationFactorSpy,
          },
        },
        {
          provide: RideRecordingService,
          useValue: {
            isRecording: isRecordingSig,
            activeRouteId: signal('route-1'),
            recordPoint: recordPointSpy,
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            // 0.1 mi in 36s => ~16.09 kph predicted
            calculateEtaSeconds: vi.fn(() => 36),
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

  it('should switch battery-saver GPS interval between 8s stopped and 1s moving on ride tab', () => {
    activeTabSig.set('ride');
    batterySaverGpsSig.set(true);

    expect(service.getFrequencySeconds()).toBe(8);

    service.startTracking();
    service.handleLocationSuccess(makePos({ latitude: 45.0, longitude: -110.0, timestamp: 10000, speed: 4 })); // 14.4 kph
    expect(service.getFrequencySeconds()).toBe(1);

    service.handleLocationSuccess(makePos({ latitude: 45.0, longitude: -110.0, timestamp: 12000, speed: 0.2 })); // 0.72 kph -> 0
    expect(service.getFrequencySeconds()).toBe(8);
  });

  it('should append GPS fixes to RideRecordingService when recording is active', () => {
    isRecordingSig.set(true);
    service.startTracking();
    service.handleLocationSuccess(
      makePos({ latitude: 45.123, longitude: -110.456, altitude: 1850, timestamp: 25000, speed: 5 }),
    );

    expect(recordPointSpy).toHaveBeenCalledWith('route-1', 45.123, -110.456, 1850, 25000);
  });

  it('should apply clamped EMA pace calibration updates when riding on-route in power mode', () => {
    service.startTracking();
    // Predicted speed from mock is ~16.09 kph; actual speed 10 m/s = 36 kph -> ratio clamped to 1.5
    service.handleLocationSuccess(makePos({ latitude: 45.0, longitude: -110.0, timestamp: 10000, speed: 10 }));

    expect(setPaceCalibrationFactorSpy).toHaveBeenCalledTimes(1);
    const updated = setPaceCalibrationFactorSpy.mock.calls[0][0];
    expect(updated).toBeCloseTo(1.04, 2); // 1.0 * 0.92 + 1.5 * 0.08
    expect(updated).toBeLessThanOrEqual(1.5);
    expect(updated).toBeGreaterThanOrEqual(0.6);

    // Speed mode skips calibration
    setPaceCalibrationFactorSpy.mockClear();
    paceModeSig.set('speed');
    service.handleLocationSuccess(makePos({ latitude: 45.001, longitude: -110.0, timestamp: 15000, speed: 10 }));
    expect(setPaceCalibrationFactorSpy).not.toHaveBeenCalled();

    // Smart mode also skips calibration (estimated directly from 24h / 30-60m buffer)
    paceModeSig.set('smart');
    service.handleLocationSuccess(makePos({ latitude: 45.002, longitude: -110.0, timestamp: 30000, speed: 10 }));
    expect(setPaceCalibrationFactorSpy).not.toHaveBeenCalled();
  });
});
