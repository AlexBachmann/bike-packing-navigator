import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { RouteSelectorViewModel } from './route-selector.viewmodel';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { ToastService } from '../../framework/notifications/toast.service';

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
});
