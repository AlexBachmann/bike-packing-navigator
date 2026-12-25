import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { AppShellViewModel } from './app-shell.viewmodel';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { ClipboardHapticsService } from '../../system/hardware/clipboard-haptics.service';
import { GpsSimulatorService } from '../../framework/navigation/gps-simulator.service';
import { signal } from '@angular/core';

describe('AppShellViewModel', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows warning toast and returns false when selecting an uncached route offline', async () => {
    const vm = TestBed.inject(AppShellViewModel);
    const manifest = TestBed.inject(RouteManifestService);
    const toast = TestBed.inject(ToastService);

    vi.spyOn(manifest, 'selectRoute').mockResolvedValue({
      ok: false,
      reason: 'offline-uncached',
      message: 'Internet connection required'
    });
    const warnSpy = vi.spyOn(toast, 'showWarning');

    const ok = await vm.selectRoute('colorado-trail');
    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith('Internet connection required');
  });

  it('syncs simulator ticks to currentMile and uses ClipboardHapticsService for vibration', () => {
    const haptics = TestBed.inject(ClipboardHapticsService);
    const vibSpy = vi.spyOn(haptics, 'vibrate').mockImplementation(() => {});

    const mockRunning = signal(false);
    const mockSimMile = signal(0);
    const mockSim = {
      running: mockRunning,
      simulatedMile: mockSimMile,
      setTrackPoints: vi.fn(),
      seek: vi.fn((m: number) => mockSimMile.set(m)),
      stop: vi.fn(() => mockRunning.set(false))
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: GpsSimulatorService, useValue: mockSim },
        { provide: ClipboardHapticsService, useValue: haptics }
      ]
    });

    const vm = TestBed.inject(AppShellViewModel);
    mockRunning.set(true);
    mockSimMile.set(12.5);
    TestBed.flushEffects();
    expect(vm.currentMile()).toBe(12.5);

    vm.toggleCategory('water');
    expect(vibSpy).toHaveBeenCalledWith(50);
  });

  it('persists selected categories and toggles milestones drawer', () => {
    const vm = TestBed.inject(AppShellViewModel);
    vm.selectOnlyCategory('water');
    expect(vm.settings.persistedCategories()).toEqual(['water']);

    vm.selectAllCategories();
    expect(vm.settings.persistedCategories()?.length).toBe(vm.availableCategories.length);

    expect(vm.showMilestonesDrawer()).toBe(false);
    vm.toggleMilestonesDrawer();
    expect(vm.showMilestonesDrawer()).toBe(true);
  });

  it('imports a valid custom GPX file and registers it with RouteManifestService', async () => {
    const vm = TestBed.inject(AppShellViewModel);
    const regSpy = vi.spyOn(vm.manifestService, 'registerCustomRoute').mockResolvedValue(undefined);
    const selectSpy = vi.spyOn(vm, 'selectRoute').mockResolvedValue(true);

    const gpx = `<?xml version="1.0"?><gpx version="1.1"><trk><name>Test Loop</name><trkseg><trkpt lat="40.0" lon="-105.0"><ele>1600</ele></trkpt><trkpt lat="40.01" lon="-105.01"><ele>1680</ele></trkpt></trkseg></trk></gpx>`;
    const file = new File([gpx], 'test-loop.gpx', { type: 'application/gpx+xml' });

    const id = await vm.importCustomGpxFile(file);
    expect(id).toMatch(/^custom-test-loop-/);
    expect(regSpy).toHaveBeenCalled();
    expect(selectSpy).toHaveBeenCalledWith(id);
  });
});
