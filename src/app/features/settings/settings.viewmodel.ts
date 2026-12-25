import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouteSectionMeta } from '../../data/models/pmtiles.model';
import { MapRendererMode } from '../../data/models/settings.model';
import { WakeLockService } from '../../framework/hardware/wake-lock.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { ResupplyCatalogService } from '../../framework/resupply/resupply-catalog.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { PwaInstallService } from '../../system/hardware/pwa-install.service';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { TileCacheService } from '../../system/storage/tile-cache.service';

@Injectable()
export class SettingsViewModel implements OnDestroy {
  readonly settings = inject(SettingsService);
  readonly resupplyCatalog = inject(ResupplyCatalogService);
  readonly pmtilesStorage = inject(PmtilesStorageService);
  readonly tileCache = inject(TileCacheService);
  readonly offlineRouteDb = inject(OfflineRouteDbService);
  readonly manifestService = inject(RouteManifestService);
  readonly wakeLock = inject(WakeLockService);
  readonly pwaInstall = inject(PwaInstallService);
  readonly toast = inject(ToastService);

  private readonly unregisterResetHandler: () => void;
  private resettingFromViewModel = false;

  readonly showClearConfirm = signal<boolean>(false);
  readonly showWipeConfirm = signal<boolean>(false);
  readonly totalUsedBytes = signal<number>(0);
  readonly quotaBytes = signal<number>(0);
  readonly archiveCount = signal<number>(0);
  readonly expandedRoutes = signal<Set<string>>(new Set());

  readonly riderPowerWatts = this.settings.riderPowerWatts;
  readonly paceMode = this.settings.paceMode;
  readonly displaySpeed = this.settings.displaySpeed;
  readonly speedUnit = this.settings.speedUnit;
  readonly mapRenderer = this.settings.mapRenderer;

  readonly routes = computed(() => this.manifestService.availableRoutes());

  readonly storageUsagePercent = computed(() => {
    const quota = this.quotaBytes();
    if (quota <= 0) return 0;
    return Math.min(100, Math.round((this.totalUsedBytes() / quota) * 100));
  });

  constructor() {
    this.unregisterResetHandler = this.settings.registerResetHandler(() => {
      if (!this.resettingFromViewModel) {
        this.resupplyCatalog.resetAllToDefault();
      }
    });
  }

  ngOnDestroy(): void {
    this.unregisterResetHandler();
  }

  /**
   * Computes storage statistics via metadata cursor without retaining full PMTiles Blobs in RAM.
   */
  async refreshStorageStats(): Promise<void> {
    try {
      const est = await this.pmtilesStorage.getStorageEstimate();
      this.totalUsedBytes.set(est.usedBytes);
      this.quotaBytes.set(est.quotaBytes);

      if (typeof this.pmtilesStorage.dbService?.listArchiveMetadata === 'function') {
        const meta = await this.pmtilesStorage.dbService.listArchiveMetadata();
        this.archiveCount.set(meta.length);
      }
    } catch {
      // Ignore storage estimate failures in restricted contexts
    }
  }

  formatBytes(bytes: number): string {
    return this.pmtilesStorage.formatBytes(bytes);
  }

  isRouteCached(routeId: string, sectionId?: string): boolean {
    return this.pmtilesStorage.isRouteCachedSync(routeId, sectionId);
  }

  isDownloading(routeId: string, sectionId?: string): boolean {
    return this.pmtilesStorage.isDownloading(routeId, sectionId);
  }

  getDownloadProgress(routeId: string, sectionId?: string): number {
    return this.pmtilesStorage.getDownloadProgress(routeId, sectionId)?.percentage ?? 0;
  }

  getEstimatedSize(routeId: string, sectionId?: string): string {
    if (sectionId) {
      const sec = this.pmtilesStorage
        .getRouteSections(routeId)
        .find((s) => s.sectionId === sectionId);
      if (sec) return this.formatBytes(sec.estimatedSizeBytes);
    }
    return this.pmtilesStorage.getEstimatedSize(routeId);
  }

  hasSections(routeId: string): boolean {
    return this.pmtilesStorage.hasSections(routeId);
  }

  getSections(routeId: string): RouteSectionMeta[] {
    return this.pmtilesStorage.getRouteSections(routeId);
  }

  toggleRouteSections(routeId: string): void {
    this.expandedRoutes.update((set) => {
      const next = new Set(set);
      if (next.has(routeId)) {
        next.delete(routeId);
      } else {
        next.add(routeId);
      }
      return next;
    });
  }

  isRouteExpanded(routeId: string): boolean {
    return this.expandedRoutes().has(routeId);
  }

  setMapRenderer(mode: MapRendererMode): void {
    if (this.settings.mapRenderer() === mode) return;
    this.settings.setMapRenderer(mode);
  }

  async downloadRoute(routeId: string, sectionId?: string): Promise<void> {
    try {
      await this.pmtilesStorage.downloadRoute(routeId, sectionId);
      await this.refreshStorageStats();
      const label = sectionId ? `${routeId} (${sectionId})` : routeId;
      this.toast.showSuccess(`Downloaded offline vector map for ${label}`);
    } catch (err: any) {
      this.toast.showError(`Download failed: ${err?.message || err}`);
    }
  }

  async deleteRoute(routeId: string, sectionId?: string): Promise<void> {
    try {
      await this.pmtilesStorage.deleteRoute(routeId, sectionId);
      await this.refreshStorageStats();
      const label = sectionId ? `${routeId} (${sectionId})` : routeId;
      this.toast.showSuccess(`Deleted offline archive for ${label}`);
    } catch (err: any) {
      this.toast.showError(`Delete failed: ${err?.message || err}`);
    }
  }

  openClearConfirm(): void {
    this.showClearConfirm.set(true);
  }

  cancelClearConfirm(): void {
    this.showClearConfirm.set(false);
  }

  /**
   * Coordinates clearing both user settings AND resupply catalog cleanly.
   */
  clearAllData(): void {
    this.resettingFromViewModel = true;
    try {
      this.settings.clearAllLocalStorage();
    } finally {
      this.resettingFromViewModel = false;
    }
    this.resupplyCatalog.resetAllToDefault();
    this.showClearConfirm.set(false);
    this.toast.showSuccess('Local storage cleared & default recipes restored');
  }

  confirmClearLocalStorage(): void {
    this.clearAllData();
  }

  openWipeConfirm(): void {
    this.showWipeConfirm.set(true);
  }

  cancelWipeConfirm(): void {
    this.showWipeConfirm.set(false);
  }

  async confirmWipeAllArchives(): Promise<void> {
    try {
      await this.pmtilesStorage.clearAllArchives();
      if (typeof this.tileCache?.clearTileCache === 'function') {
        await this.tileCache.clearTileCache();
      }
      if (typeof this.offlineRouteDb?.clearAll === 'function') {
        await this.offlineRouteDb.clearAll();
      }
      await this.refreshStorageStats();
      this.showWipeConfirm.set(false);
      this.toast.showSuccess('All offline vector map archives wiped');
    } catch (err: any) {
      this.toast.showError(`Failed to wipe archives: ${err?.message || err}`);
    }
  }
}
