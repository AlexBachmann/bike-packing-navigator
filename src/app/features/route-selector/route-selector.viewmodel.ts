import { Injectable, computed, inject, signal } from '@angular/core';
import { RouteSummary } from '../../data/models/route.model';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { RouteManifestService, RouteSelectResult } from '../../framework/route/route-manifest.service';

/**
 * Component-scoped ViewModel for the Route Selector modal.
 * Handles search filtering, vector cache status, route selection results,
 * and surfacing PMTiles download errors via ToastService.
 */
@Injectable()
export class RouteSelectorViewModel {
  readonly manifestService = inject(RouteManifestService);
  readonly pmtilesStorage = inject(PmtilesStorageService);
  readonly toastService = inject(ToastService);

  readonly overrideRoutes = signal<RouteSummary[] | null>(null);
  readonly overrideActiveRouteId = signal<string | null | undefined>(undefined);
  readonly searchQuery = signal<string>('');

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
}
