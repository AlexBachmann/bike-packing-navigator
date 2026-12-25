import { Injectable, computed, inject, signal } from '@angular/core';
import { parseGpxXml } from '../../data/math/gpx-io';
import { FEET_PER_METER } from '../../data/math/units';
import { RouteDataPackage, RouteSummary } from '../../data/models/route.model';
import { FileIoService } from '../../system/hardware/file-io.service';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { RouteManifestService, RouteSelectResult } from '../../framework/route/route-manifest.service';

/**
 * Component-scoped ViewModel for the Route Selector modal.
 * Handles search filtering, exact PMTiles size/cache status, custom GPX import/delete,
 * route selection results, and surfacing PMTiles download errors via ToastService.
 */
@Injectable()
export class RouteSelectorViewModel {
  readonly manifestService = inject(RouteManifestService);
  readonly pmtilesStorage = inject(PmtilesStorageService);
  readonly toastService = inject(ToastService);
  readonly fileIo = inject(FileIoService);

  readonly overrideRoutes = signal<RouteSummary[] | null>(null);
  readonly overrideActiveRouteId = signal<string | null | undefined>(undefined);
  readonly searchQuery = signal<string>('');
  readonly isImportingGpx = signal<boolean>(false);

  readonly availableRoutes = computed<RouteSummary[]>(() => {
    const passed = this.overrideRoutes();
    const list = passed && passed.length > 0 ? passed : this.manifestService.availableRoutes();
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly activeRouteId = computed<string | null>(() => {
    const passed = this.overrideActiveRouteId();
    if (passed !== undefined) return passed;
    return this.manifestService.activeRouteId();
  });

  readonly filteredRoutes = computed<RouteSummary[]>(() => {
    const list = this.availableRoutes();
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) return list;

    return list.filter((r) => {
      return (
        r.name.toLowerCase().includes(query) ||
        (r.shortName || '').toLowerCase().includes(query) ||
        (r.badge || '').toLowerCase().includes(query) ||
        (r.description || '').toLowerCase().includes(query) ||
        (r.startLocation || '').toLowerCase().includes(query) ||
        (r.endLocation || '').toLowerCase().includes(query) ||
        (r.highestPoint || r.iconicPass || '').toLowerCase().includes(query) ||
        (r.iconicCheckpoints || []).some((c) => c.toLowerCase().includes(query))
      );
    });
  });

  clearSearch(): void {
    this.searchQuery.set('');
  }

  isRouteCached(routeId: string): boolean {
    return this.pmtilesStorage.isRouteCachedSync(routeId);
  }

  isDownloading(routeId: string): boolean {
    return this.pmtilesStorage.isDownloading(routeId);
  }

  getDownloadProgress(routeId: string): number {
    return this.pmtilesStorage.getDownloadProgress(routeId)?.percentage ?? 0;
  }

  getEstimatedSize(routeId: string): string {
    return this.pmtilesStorage.getEstimatedSize(routeId);
  }

  async selectRoute(routeId: string): Promise<RouteSelectResult> {
    const result = await this.manifestService.selectRoute(routeId);
    if (!result.ok && result.message) {
      this.toastService.showWarning(result.message);
    }
    return result;
  }

  async downloadVector(routeId: string): Promise<boolean> {
    try {
      await this.pmtilesStorage.downloadRoute(routeId);
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Download failed.';
      this.toastService.showError(`Failed to download vector map for '${routeId}': ${detail}`);
      return false;
    }
  }

  async deleteCustomRoute(routeId: string): Promise<void> {
    await this.manifestService.deleteCustomRoute(routeId);
    this.toastService.show('Custom route deleted', 'info');
  }

  async importGpxFile(file: File): Promise<string | null> {
    this.isImportingGpx.set(true);
    try {
      const xml = await this.fileIo.readTextFile(file);
      const parsed = parseGpxXml(xml);
      const slug = parsed.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'custom-route';
      const routeId = `custom-${slug}-${Date.now().toString(36)}`;
      const shortName = parsed.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'GPX';
      const firstPt = parsed.trackPoints[0];

      const summary: RouteSummary = {
        id: routeId,
        name: parsed.name,
        shortName,
        badge: shortName,
        startLocation: 'Start',
        endLocation: 'Finish',
        totalDistanceMiles: parsed.totalMiles,
        totalDistanceKm: parsed.totalKm,
        elevationGainFt: Math.round(parsed.elevationGainM * FEET_PER_METER),
        elevationGainM: parsed.elevationGainM,
        elevationLossMeters: parsed.elevationLossM,
        lowestElevationMeters: parsed.lowestEleM,
        highestElevationMeters: parsed.highestEleM,
        highestElevationFeet: Math.round(parsed.highestEleM * FEET_PER_METER),
        highestPoint: `${parsed.highestEleM} m`,
        iconicCheckpoints: [],
        description: `Imported custom GPX route (${parsed.trackPoints.length} track points).`,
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
      this.toastService.showSuccess(`Imported "${parsed.name}"`);
      return routeId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse GPX file.';
      this.toastService.showError(`GPX import failed: ${msg}`);
      return null;
    } finally {
      this.isImportingGpx.set(false);
    }
  }
}
