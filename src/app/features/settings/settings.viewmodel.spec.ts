import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { WakeLockService } from '../../framework/hardware/wake-lock.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { ResupplyCatalogService } from '../../framework/resupply/resupply-catalog.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { FileIoService } from '../../system/hardware/file-io.service';
import { PwaInstallService } from '../../system/hardware/pwa-install.service';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { TileCacheService } from '../../system/storage/tile-cache.service';
import { SettingsViewModel } from './settings.viewmodel';

describe('SettingsViewModel', () => {
  let vm: SettingsViewModel;
  let clearAllLocalStorageMock: ReturnType<typeof vi.fn>;
  let resetAllToDefaultMock: ReturnType<typeof vi.fn>;
  let registeredHook: (() => void) | null = null;
  let setMapRendererMock: ReturnType<typeof vi.fn>;
  let listArchiveMetadataMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    registeredHook = null;
    clearAllLocalStorageMock = vi.fn(() => registeredHook?.());
    resetAllToDefaultMock = vi.fn();
    setMapRendererMock = vi.fn();
    listArchiveMetadataMock = vi.fn().mockResolvedValue([{ key: 'r1', sizeBytes: 1000 }]);

    TestBed.configureTestingModule({
      providers: [
        SettingsViewModel,
        {
          provide: SettingsService,
          useValue: {
            riderPowerWatts: signal(150),
            paceMode: signal('power'),
            displaySpeed: signal(10),
            speedUnit: signal('mph'),
            mapRenderer: signal<'auto' | 'raster'>('auto'),
            paceCalibrationFactor: signal(1.12),
            registerResetHandler: (fn: () => void) => {
              registeredHook = fn;
              return () => {
                if (registeredHook === fn) registeredHook = null;
              };
            },
            clearAllLocalStorage: clearAllLocalStorageMock,
            setMapRenderer: setMapRendererMock,
            setPaceCalibrationFactor: vi.fn(),
            exportBackupJson: vi.fn(() => '{"version":1}'),
            importBackupJson: vi.fn(() => ({ ok: true })),
          },
        },
        {
          provide: ResupplyCatalogService,
          useValue: { resetAllToDefault: resetAllToDefaultMock },
        },
        {
          provide: PmtilesStorageService,
          useValue: {
            dbService: { listArchiveMetadata: listArchiveMetadataMock },
            getStorageEstimate: vi.fn().mockResolvedValue({ usedBytes: 1024, quotaBytes: 4096 }),
            formatBytes: (b: number) => `${b} B`,
            isRouteCachedSync: () => false,
            isDownloading: () => false,
            getDownloadProgress: () => undefined,
            getEstimatedSize: () => '10 MB',
            hasSections: () => false,
            getRouteSections: () => [],
            downloadRoute: vi.fn(),
            deleteRoute: vi.fn(),
            clearAllArchives: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: TileCacheService,
          useValue: { clearTileCache: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: OfflineRouteDbService,
          useValue: { clearAll: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: RouteManifestService,
          useValue: {
            availableRoutes: signal([]),
            activeRouteId: signal('test-route'),
            activeRouteSummary: signal({ name: 'Test Route' }),
            registerCustomRoute: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: RouteDataService,
          useValue: {
            trackPoints: signal([
              [40.0, -105.0, 1600, 0, 0],
              [40.01, -105.01, 1650, 1.4, 0.87],
            ]),
          },
        },
        {
          provide: FileIoService,
          useValue: {
            downloadTextFile: vi.fn(() => true),
            readTextFile: vi.fn().mockResolvedValue('{"version":1}'),
          },
        },
        { provide: WakeLockService, useValue: {} },
        { provide: PwaInstallService, useValue: {} },
        ToastService,
      ],
    });
    vm = TestBed.inject(SettingsViewModel);
  });

  it('should clear both settings and resupply catalog exactly once on clearAllData', () => {
    vm.clearAllData();
    expect(clearAllLocalStorageMock).toHaveBeenCalledTimes(1);
    expect(resetAllToDefaultMock).toHaveBeenCalledTimes(1);
  });

  it('should compute storage stats via listArchiveMetadata without loading Blobs', async () => {
    await vm.refreshStorageStats();
    expect(listArchiveMetadataMock).toHaveBeenCalledTimes(1);
    expect(vm.totalUsedBytes()).toBe(1024);
    expect(vm.storageUsagePercent()).toBe(25);
    expect(vm.archiveCount()).toBe(1);
  });

  it('should avoid redundant setMapRenderer calls for the same mode', () => {
    vm.setMapRenderer('auto');
    expect(setMapRendererMock).not.toHaveBeenCalled();

    vm.setMapRenderer('raster');
    expect(setMapRendererMock).toHaveBeenCalledWith('raster');
  });

  it('resets pace calibration, exports backup JSON, and exports active route GPX', async () => {
    const settings = TestBed.inject(SettingsService);
    const fileIo = TestBed.inject(FileIoService);

    vm.resetPaceCalibration();
    expect(settings.setPaceCalibrationFactor).toHaveBeenCalledWith(1.0);

    expect(vm.exportBackupJson()).toBe(true);
    expect(fileIo.downloadTextFile).toHaveBeenCalledWith(
      expect.stringContaining('bikepack-navigator-backup-'),
      '{"version":1}',
      'application/json'
    );

    const backupFile = new File(['{"version":1}'], 'backup.json', { type: 'application/json' });
    expect(await vm.importBackupJsonFile(backupFile)).toBe(true);
    expect(settings.importBackupJson).toHaveBeenCalledWith('{"version":1}');

    expect(vm.exportActiveRouteGpx()).toBe(true);
    expect(fileIo.downloadTextFile).toHaveBeenCalledWith(
      'test-route.gpx',
      expect.stringContaining('<gpx'),
      'application/gpx+xml'
    );
  });
});
