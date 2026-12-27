import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouteSectionMeta } from '../../data/models/pmtiles.model';
import { RouteDataPackage, RouteSummary } from '../../data/models/route.model';
import { MapRendererMode, SmartPowerWindowMinutes } from '../../data/models/settings.model';
import { parseGpxXml, serializeRouteToGpx } from '../../data/math/gpx-io';
import { FEET_PER_METER } from '../../data/math/units';
import { WakeLockService } from '../../framework/hardware/wake-lock.service';
import { RiderTelemetryService } from '../../framework/navigation/rider-telemetry.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { SmartPowerService } from '../../framework/physics/smart-power.service';
import { ResupplyCatalogService } from '../../framework/resupply/resupply-catalog.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { FileIoService } from '../../system/hardware/file-io.service';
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
  readonly routeService = inject(RouteDataService);
  readonly fileIo = inject(FileIoService);
  readonly wakeLock = inject(WakeLockService);
  readonly pwaInstall = inject(PwaInstallService);
  readonly riderTelemetry = inject(RiderTelemetryService);
  readonly smartPower = inject(SmartPowerService);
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
  readonly effectivePowerWatts = this.settings.effectivePowerWatts;
  readonly smartPowerEstimate = this.settings.smartPowerEstimate;
  readonly smartPowerWindowMinutes = this.settings.smartPowerWindowMinutes;
  readonly telemetryPointCount = this.riderTelemetry.pointCount;
  readonly telemetryOldestTimestamp = this.riderTelemetry.oldestTimestamp;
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

  resetPaceCalibration(): void {
    this.settings.setPaceCalibrationFactor(1.0);
    this.toast.showSuccess('Pace calibration reset to 1.00×');
  }

  exportBackupJson(): boolean {
    try {
      const json = this.settings.exportBackupJson();
      const dateStr = new Date().toISOString().slice(0, 10);
      const ok = this.fileIo.downloadTextFile(
        `bikepack-navigator-backup-${dateStr}.json`,
        json,
        'application/json'
      );
      if (ok) {
        this.toast.showSuccess('Backup JSON exported');
      } else {
        this.toast.showError('File download unavailable in this environment');
      }
      return ok;
    } catch (err: any) {
      this.toast.showError(`Backup export failed: ${err?.message || err}`);
      return false;
    }
  }

  async importBackupJsonFile(file: File): Promise<boolean> {
    try {
      const raw = await this.fileIo.readTextFile(file);
      const result = this.settings.importBackupJson(raw);
      if (!result.ok) {
        this.toast.showError(`Backup import failed: ${result.error || 'Invalid backup file'}`);
        return false;
      }
      await this.refreshStorageStats();
      this.toast.showSuccess('Backup restored successfully');
      return true;
    } catch (err: any) {
      this.toast.showError(`Backup import failed: ${err?.message || err}`);
      return false;
    }
  }

  exportActiveRouteGpx(): boolean {
    const pts = this.routeService.trackPoints();
    if (!pts || pts.length < 2) {
      this.toast.showWarning('No active route loaded to export.');
      return false;
    }
    const summary = this.manifestService.activeRouteSummary();
    const name = summary?.name || this.manifestService.activeRouteId() || 'route';
    const slug = (this.manifestService.activeRouteId() || 'route').replace(/[^a-z0-9-_]+/gi, '-');
    const gpx = serializeRouteToGpx(name, pts);
    const ok = this.fileIo.downloadTextFile(`${slug}.gpx`, gpx, 'application/gpx+xml');
    if (ok) {
      this.toast.showSuccess(`Exported ${name} as GPX`);
    } else {
      this.toast.showError('File download unavailable in this environment');
    }
    return ok;
  }

  async importCustomGpxFile(file: File): Promise<string | null> {
    try {
      const xml = await this.fileIo.readTextFile(file);
      const fallbackName = file.name.replace(/\.gpx$/i, '').trim() || 'Custom GPX Route';
      const parsed = parseGpxXml(xml);
      if (!parsed.trackPoints || parsed.trackPoints.length < 2) {
        this.toast.showError('GPX file must contain at least 2 track points.');
        return null;
      }

      const routeName = (parsed.name && parsed.name.trim()) ? parsed.name.trim() : fallbackName;
      const slug = routeName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'custom';
      const routeId = `custom-${slug}-${Date.now().toString(36)}`;
      const badge = routeName
        .split(/\s+/)
        .map((w) => w[0] || '')
        .join('')
        .toUpperCase()
        .slice(0, 3) || 'GPX';
      const firstPt = parsed.trackPoints[0];

      const summary: RouteSummary = {
        id: routeId,
        name: routeName,
        shortName: badge,
        badge,
        startLocation: 'Custom GPX Start',
        endLocation: 'Custom GPX Finish',
        totalDistanceMiles: Math.round(parsed.totalMiles * 10) / 10,
        totalDistanceKm: Math.round(parsed.totalKm * 10) / 10,
        elevationGainFt: Math.round(parsed.elevationGainM * FEET_PER_METER),
        elevationGainM: Math.round(parsed.elevationGainM),
        elevationLossMeters: Math.round(parsed.elevationLossM),
        lowestElevationMeters: Math.round(parsed.lowestEleM),
        highestElevationMeters: Math.round(parsed.highestEleM),
        highestElevationFeet: Math.round(parsed.highestEleM * FEET_PER_METER),
        iconicCheckpoints: parsed.milestones.slice(0, 4).map((m) => m.name),
        description: `Imported custom GPX route (${parsed.trackPoints.length.toLocaleString()} track points).`,
        startCoordinates: [firstPt[0], firstPt[1]],
        bounds: parsed.bounds,
        isCustom: true
      };

      const pkg: RouteDataPackage = {
        routeId,
        track: {
          total_km: parsed.totalKm,
          total_miles: parsed.totalMiles,
          points: parsed.trackPoints
        },
        places: [],
        surfaces: [],
        climbs: parsed.climbs,
        passes: parsed.passes,
        milestones: parsed.milestones,
        cachedAt: Date.now()
      };

      await this.manifestService.registerCustomRoute(summary, pkg);
      this.toast.showSuccess(`Imported "${routeName}" (${summary.totalDistanceMiles} mi).`);
      return routeId;
    } catch (err: any) {
      this.toast.showError(`GPX import failed: ${err?.message || err}`);
      return null;
    }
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
    void this.riderTelemetry.clear();
    this.showClearConfirm.set(false);
    this.toast.showSuccess('Local storage cleared & default recipes restored');
  }

  setSmartPowerWindowMinutes(minutes: SmartPowerWindowMinutes): void {
    this.settings.setSmartPowerWindowMinutes(minutes);
  }

  async clear24hTelemetry(): Promise<void> {
    await this.riderTelemetry.clear();
    this.smartPower.recompute();
    this.toast.showSuccess('Cleared 24-hour rider telemetry buffer');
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
