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

  it('computes solar status, night HUD mode, live grade/VAM, and next water/town pills', () => {
    const routeData = TestBed.inject(RouteDataService);
    const vm = TestBed.inject(RideCockpitViewModel);

    routeData.trackPoints.set([
      [40.0, -105.0, 1500, 0, 0],
      [40.0, -104.98, 1600, 1.609344, 1.0], // ~6.2% climb
      [40.0, -104.96, 1700, 3.218688, 2.0]
    ]);
    routeData.places.set([
      {
        id: 'w1',
        name: 'Spring',
        category: 'water',
        type: 'spring',
        is_in_town: false,
        location: { lat: 40, lon: -104.95 },
        distance_to_trail_km: 0,
        route_km: 4.828,
        route_mile: 3.0
      },
      {
        id: 't1',
        name: 'Silverton',
        category: 'town',
        type: 'town',
        is_in_town: true,
        location: { lat: 40, lon: -104.8 },
        distance_to_trail_km: 0,
        route_km: 16.093,
        route_mile: 10.0
      }
    ]);

    vm.bindInputs(1.0, 'miles', {
      enabled: true,
      loading: false,
      lastUpdated: new Date(),
      latitude: 40.0,
      longitude: -104.98,
      accuracyMeters: 5,
      error: null,
      speedKph: 10,
      projection: {
        distanceKm: 0,
        distanceMiles: 0,
        projectedRouteKm: 1.609344,
        projectedRouteMile: 1.0,
        exactProjectedMile: 1.0,
        isOffRoute: false,
        nearestPointOnTrail: { lat: 40.0, lon: -104.98, ele: 1600 },
        nearestMile: 1.0
      }
    });

    expect(vm.liveGradePercent()).toBeGreaterThan(5);
    expect(vm.liveVamMph()).toBeGreaterThan(500);
    expect(vm.nextWaterSummary()).toContain('2.0 mi');
    expect(vm.nextTownSummary()).toContain('Silverton');

    vm.settings.setNightHudMode('on');
    expect(vm.isNightHudActive()).toBe(true);
    vm.toggleNightHudMode(); // on -> off
    expect(vm.isNightHudActive()).toBe(false);
    vm.toggleNightHudMode(); // off -> auto
    expect(vm.settings.nightHudMode()).toBe('auto');
  });

  it('dedupes turn and proximity audio chimes and supports recording export', async () => {
    const routeData = TestBed.inject(RouteDataService);
    const audio = TestBed.inject(AudioAlertService);
    const proxSpy = vi.spyOn(audio, 'playProximityChime').mockResolvedValue();

    routeData.activeRouteId.set('ct');
    routeData.places.set([
      {
        id: 'w1',
        name: 'Creek',
        category: 'water',
        type: 'stream',
        is_in_town: false,
        location: { lat: 40, lon: -105 },
        distance_to_trail_km: 0,
        route_km: 1.9,
        route_mile: 1.2,
        treatment_required: true
      }
    ]);

    const vm = TestBed.inject(RideCockpitViewModel);
    vm.bindInputs(1.0, 'km', null);
    TestBed.flushEffects();
    expect(proxSpy).toHaveBeenCalledTimes(1);
    expect(proxSpy).toHaveBeenCalledWith('water');

    // Slight movement keeping same alert ID should not re-chime
    vm.bindInputs(1.02, 'km', null);
    TestBed.flushEffects();
    expect(proxSpy).toHaveBeenCalledTimes(1);

    // Recording toggle + GPX export
    vm.toggleRecording();
    expect(vm.isRecording()).toBe(true);
    await vm.rideRecording.recordPoint('ct', 40, -105, 2000, 1000);
    await vm.rideRecording.recordPoint('ct', 40.01, -105, 2050, 2000);
    const dlSpy = vi.spyOn(vm.fileIo, 'downloadTextFile').mockReturnValue(true);
    expect(vm.exportRecordedGpx()).toBe(true);
    expect(dlSpy).toHaveBeenCalledWith(
      'ct-recorded.gpx',
      expect.stringContaining('<gpx'),
      'application/gpx+xml'
    );
    vm.toggleRecording();
    expect(vm.isRecording()).toBe(false);
    await vm.clearRecording();
    expect(vm.recordedPoints().length).toBe(0);
  });
});
