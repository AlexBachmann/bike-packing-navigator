import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { RouteMapViewModel } from './route-map.viewmodel';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { SettingsService } from '../../framework/settings/settings.service';

describe('RouteMapViewModel', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        RouteMapViewModel
      ]
    });
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('awaits pmtilesStorage.ready and resolves initial style mode once cleanly', async () => {
    const pmtiles = TestBed.inject(PmtilesStorageService);
    const routeData = TestBed.inject(RouteDataService);
    const settings = TestBed.inject(SettingsService);

    routeData.activeRouteId.set('ct');
    settings.setMapRenderer('auto');

    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((r) => { resolveReady = r; });
    Object.defineProperty(pmtiles, 'ready', { value: readyPromise, configurable: true });
    const cachedSpy = vi.spyOn(pmtiles, 'isRouteCached').mockResolvedValue(true);

    const vm = TestBed.inject(RouteMapViewModel);
    const initPromise = vm.resolveInitialMode();
    expect(cachedSpy).not.toHaveBeenCalled();

    resolveReady();
    const resolved = await initPromise;
    expect(resolved.mode).toBe('vector');
    expect(resolved.isVectorCached).toBe(true);
    expect(vm.activeMapMode()).toBe('vector');

    // Re-checking same route when mode hasn't changed does not trigger redundant reload
    const recheck = await vm.checkRouteCacheAndApplyRenderer(false);
    expect(recheck.shouldReloadStyle).toBe(false);
  });

  it('persists activePoiFilter, toggles corridor/color mode, and exports active route GPX', () => {
    const settings = TestBed.inject(SettingsService);
    const routeData = TestBed.inject(RouteDataService);
    settings.setPersistedMapPoiFilter('water');

    const vm = TestBed.inject(RouteMapViewModel);
    expect(vm.activePoiFilter()).toBe('water');

    vm.setPoiFilter('grocery');
    expect(settings.persistedMapPoiFilter()).toBe('grocery');

    expect(vm.showCorridor()).toBe(false);
    vm.toggleCorridor();
    expect(vm.showCorridor()).toBe(true);

    expect(vm.routeColorMode()).toBe('standard');
    expect(vm.cycleRouteColorMode()).toBe('surface');
    expect(vm.cycleRouteColorMode()).toBe('grade');
    expect(vm.cycleRouteColorMode()).toBe('standard');

    routeData.activeRouteId.set('ct');
    routeData.trackPoints.set([
      [40.0, -105.0, 1600, 0, 0],
      [40.01, -105.01, 1650, 1.4, 0.87]
    ]);
    const dlSpy = vi.spyOn(vm.fileIo, 'downloadTextFile').mockReturnValue(true);
    expect(vm.exportActiveRouteGpx()).toBe(true);
    expect(dlSpy).toHaveBeenCalledWith(
      'ct.gpx',
      expect.stringContaining('<gpx'),
      'application/gpx+xml'
    );
  });
});
