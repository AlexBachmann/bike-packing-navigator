import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { RideCockpitViewModel } from './ride-cockpit.viewmodel';
import { AudioAlertService } from '../../framework/navigation/audio-alert.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';

describe('RideCockpitViewModel', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        RideCockpitViewModel
      ]
    });
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('feeds 0m deviation into audioAlert.processDistance() so latch resets on return to course', () => {
    const routeData = TestBed.inject(RouteDataService);
    const audio = TestBed.inject(AudioAlertService);
    const processSpy = vi.spyOn(audio, 'processDistance').mockResolvedValue(false);

    routeData.trackPoints.set([
      [40.0, -105.0, 1600, 0, 0],
      [40.1, -105.0, 1600, 11.1, 6.9]
    ]);

    const vm = TestBed.inject(RideCockpitViewModel);
    vm.bindInputs(0, 'km', {
      enabled: true,
      loading: false,
      lastUpdated: new Date(),
      latitude: 40.0,
      longitude: -105.0,
      accuracyMeters: 5,
      error: null,
      projection: null
    });

    vi.spyOn(routeData, 'projectOntoRoute').mockReturnValue({
      distanceKm: 0,
      distanceMiles: 0,
      projectedRouteKm: 0,
      projectedRouteMile: 0,
      isOffRoute: false,
      nearestPointOnTrail: { lat: 40.0, lon: -105.0, ele: 1600 },
      nearestMile: 0,
      exactDistanceMeters: 0,
      exactProjectedMile: 0
    });

    TestBed.flushEffects();
    expect(processSpy).toHaveBeenCalledWith(0);
  });

  it('uses exactDistanceMeters for off-course calculation instead of rounded distanceKm', () => {
    const routeData = TestBed.inject(RouteDataService);
    const vm = TestBed.inject(RideCockpitViewModel);

    vi.spyOn(routeData, 'projectOntoRoute').mockReturnValue({
      distanceKm: 0.03, // rounded to 30m (under 35m threshold)
      distanceMiles: 0.02,
      projectedRouteKm: 0,
      projectedRouteMile: 0,
      isOffRoute: false,
      nearestPointOnTrail: { lat: 40.0, lon: -105.0, ele: 1600 },
      nearestMile: 0,
      exactDistanceMeters: 37.4, // true deviation > 35m threshold
      exactProjectedMile: 0
    });

    vm.bindInputs(0, 'km', {
      enabled: true,
      loading: false,
      lastUpdated: new Date(),
      latitude: 40.0003,
      longitude: -105.0,
      accuracyMeters: 5,
      error: null,
      projection: null
    });

    expect(vm.offCourseStatus().distanceMeters).toBeCloseTo(37.4, 2);
    expect(vm.offCourseStatus().isOffCourse).toBe(true);
  });

  it('clamps UI simulator speed to >= 0 and awaits pmtilesStorage.ready when checking cache', async () => {
    const pmtiles = TestBed.inject(PmtilesStorageService);
    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((r) => { resolveReady = r; });
    Object.defineProperty(pmtiles, 'ready', { value: readyPromise, configurable: true });
    const cachedSpy = vi.spyOn(pmtiles, 'isRouteCachedSync').mockReturnValue(true);

    const vm = TestBed.inject(RideCockpitViewModel);
    vm.setSimSpeed(-25);
    expect(vm.simSpeedInput()).toBe(0);
    vm.setSimSpeed(Number.NaN);
    expect(vm.simSpeedInput()).toBe(0);

    const checkPromise = vm.checkVectorCache('ct');
    expect(cachedSpy).not.toHaveBeenCalled();

    resolveReady();
    expect(await checkPromise).toBe(true);
    expect(vm.isVectorCached()).toBe(true);
  });
});
