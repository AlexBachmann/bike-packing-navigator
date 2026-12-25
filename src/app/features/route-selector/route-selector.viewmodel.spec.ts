import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { RouteSelectorViewModel } from './route-selector.viewmodel';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';

describe('RouteSelectorViewModel', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        RouteSelectorViewModel
      ]
    });
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('surfaces PMTiles download errors via ToastService.showError()', async () => {
    const pmtiles = TestBed.inject(PmtilesStorageService);
    const toast = TestBed.inject(ToastService);
    vi.spyOn(pmtiles, 'downloadRoute').mockRejectedValue(new Error('Network offline'));
    const errorSpy = vi.spyOn(toast, 'showError');

    const vm = TestBed.inject(RouteSelectorViewModel);
    const ok = await vm.downloadVector('ct');

    expect(ok).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Network offline')
    );
  });

  it('imports and deletes custom GPX routes with toast feedback', async () => {
    const manifest = TestBed.inject(RouteManifestService);
    const toast = TestBed.inject(ToastService);
    const registerSpy = vi.spyOn(manifest, 'registerCustomRoute').mockResolvedValue();
    const deleteSpy = vi.spyOn(manifest, 'deleteCustomRoute').mockResolvedValue();
    const okToastSpy = vi.spyOn(toast, 'showSuccess');

    const vm = TestBed.inject(RouteSelectorViewModel);
    const gpx = `<?xml version="1.0"?><gpx><trk><name>Alpine Loop</name><trkseg>
      <trkpt lat="40.0" lon="-105.0"><ele>1500</ele></trkpt>
      <trkpt lat="40.02" lon="-105.02"><ele>1700</ele></trkpt>
    </trkseg></trk></gpx>`;
    const file = { text: async () => gpx } as unknown as File;

    const newId = await vm.importGpxFile(file);
    expect(newId).toMatch(/^custom-alpine-loop-/);
    expect(registerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Alpine Loop', isCustom: true }),
      expect.objectContaining({ routeId: newId })
    );
    expect(okToastSpy).toHaveBeenCalledWith(expect.stringContaining('Alpine Loop'));

    await vm.deleteCustomRoute(newId!);
    expect(deleteSpy).toHaveBeenCalledWith(newId);
  });
});
