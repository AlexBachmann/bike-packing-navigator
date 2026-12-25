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
});
