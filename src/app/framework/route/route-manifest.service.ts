import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, from, of } from 'rxjs';
import { catchError, map, switchMap, tap } from 'rxjs/operators';
import { RouteSummary, RouteManifest, RouteDataPackage } from '../../data/models/route.model';
import { SettingsService } from '../settings/settings.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { LocalStorageAdapter } from '../../system/storage/local-storage.adapter';
import { PmtilesMetadataService } from '../../system/pmtiles/pmtiles-metadata.service';

export const CUSTOM_ROUTES_STORAGE_KEY = 'bpn_custom_routes_v1';

export interface RouteSelectResult {
  ok: boolean;
  reason?: 'not-found' | 'offline-uncached';
  message?: string;
}

export function getRouteKeyFromUrl(): string | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const searchParams = new URLSearchParams(window.location.search);
  return searchParams.get('route');
}

export function syncRouteKeyToUrl(routeKey: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.history || !window.location) return;
    if (!window.location.protocol || !window.location.protocol.startsWith('http')) return;
    const url = new URL(window.location.href);
    if (routeKey) {
      url.searchParams.set('route', routeKey);
    } else {
      url.searchParams.delete('route');
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore in non-browser or test environments
  }
}

@Injectable({
  providedIn: 'root'
})
export class RouteManifestService {
  private readonly http = inject(HttpClient);
  private readonly settings = inject(SettingsService);
  private readonly networkStatus = inject(NetworkStatusService);
  private readonly offlineDb = inject(OfflineRouteDbService);
  private readonly localStorageAdapter = inject(LocalStorageAdapter);
  private readonly pmtilesMeta = inject(PmtilesMetadataService);

  private staticRoutes: RouteSummary[] = [];

  readonly customRoutes = signal<RouteSummary[]>([]);
  readonly availableRoutes = signal<RouteSummary[]>([]);
  readonly activeRouteId = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);

  readonly isManifestLoading = this.isLoading.asReadonly();
  readonly manifestError = this.error.asReadonly();

  readonly activeRouteSummary = computed<RouteSummary | null>(() => {
    const id = this.activeRouteId();
    if (!id) return null;
    return this.availableRoutes().find((r) => r.id === id) || null;
  });

  loadManifest(): Observable<RouteSummary[]> {
    this.isLoading.set(true);
    this.error.set(null);
    const loadedCustom = this.loadCustomRoutes();

    return this.http.get<RouteManifest | RouteSummary[]>('/data/routes.json').pipe(
      map((res) => (Array.isArray(res) ? res : (res?.routes ?? []))),
      tap((routes) => {
        this.staticRoutes = routes;
        this.pmtilesMeta.registerRouteSizes(routes);
        const merged = this.mergeRoutes(routes, loadedCustom);
        this.availableRoutes.set(merged);
        this.isLoading.set(false);
      }),
      map((routes) => this.mergeRoutes(routes, this.customRoutes())),
      switchMap((mergedRoutes) =>
        from(this.initializeActiveRoute(mergedRoutes)).pipe(map(() => mergedRoutes))
      ),
      catchError((err) => {
        console.error('Failed to load route manifest:', err);
        this.error.set('Failed to load available routes manifest.');
        this.availableRoutes.set([...this.customRoutes()]);
        this.isLoading.set(false);
        return of([...this.customRoutes()]);
      })
    );
  }

  /**
   * Loads persisted custom GPX route summaries and merges them into `availableRoutes`.
   */
  loadCustomRoutes(): RouteSummary[] {
    const stored = this.localStorageAdapter.getJson<RouteSummary[]>(CUSTOM_ROUTES_STORAGE_KEY);
    const valid = Array.isArray(stored)
      ? stored
          .filter((r) => r && typeof r.id === 'string' && r.id.length > 0)
          .map((r) => ({ ...r, isCustom: true }))
      : [];
    this.customRoutes.set(valid);
    this.availableRoutes.set(this.mergeRoutes(this.staticRoutes, valid));
    return valid;
  }

  /**
   * Persists a custom GPX route package into IndexedDB and registers its summary
   * alongside the static manifest.
   */
  async registerCustomRoute(summary: RouteSummary, pkg: RouteDataPackage): Promise<void> {
    const customSummary: RouteSummary = {
      ...summary,
      isCustom: true
    };
    const customPkg: RouteDataPackage = {
      ...pkg,
      routeId: customSummary.id
    };

    await this.offlineDb.saveRoutePackage(customPkg);

    const nextCustom = [
      ...this.customRoutes().filter((r) => r.id !== customSummary.id),
      customSummary
    ];
    this.customRoutes.set(nextCustom);
    this.localStorageAdapter.setJson(CUSTOM_ROUTES_STORAGE_KEY, nextCustom);
    this.availableRoutes.set(this.mergeRoutes(this.staticRoutes, nextCustom));
  }

  /**
   * Removes a custom GPX route from IndexedDB and the manifest list.
   */
  async deleteCustomRoute(routeId: string): Promise<void> {
    await this.offlineDb.removeRoutePackage(routeId);

    const nextCustom = this.customRoutes().filter((r) => r.id !== routeId);
    this.customRoutes.set(nextCustom);
    this.localStorageAdapter.setJson(CUSTOM_ROUTES_STORAGE_KEY, nextCustom);
    this.availableRoutes.set(this.mergeRoutes(this.staticRoutes, nextCustom));

    if (this.activeRouteId() === routeId) {
      await this.selectRoute(null);
    }
  }

  private mergeRoutes(staticList: RouteSummary[], customList: RouteSummary[]): RouteSummary[] {
    const staticIds = new Set(staticList.map((r) => r.id));
    const uniqueCustom = customList.filter((r) => !staticIds.has(r.id));
    return [...staticList, ...uniqueCustom];
  }

  private async initializeActiveRoute(routes: RouteSummary[]): Promise<void> {
    if (this.activeRouteId()) {
      return;
    }

    const urlKey = getRouteKeyFromUrl();
    if (urlKey && routes.some((r) => r.id === urlKey)) {
      await this.selectRoute(urlKey, false);
      return;
    }

    const savedKey = this.settings.selectedRouteKey();
    if (savedKey && routes.some((r) => r.id === savedKey)) {
      await this.selectRoute(savedKey, false);
      return;
    }

    this.activeRouteId.set(null);
  }

  validateRouteId(routeId: string): boolean {
    return this.availableRoutes().some((r) => r.id === routeId);
  }

  /**
   * Selects the active route without coupling to ToastService.
   * Returns a structured `RouteSelectResult` so presentation/feature layers decide how to notify the user.
   */
  async selectRoute(routeId: string | null, updateUrl: boolean = true): Promise<RouteSelectResult> {
    if (!routeId) {
      this.activeRouteId.set(null);
      this.lastError.set(null);
      this.settings.setSelectedRouteKey(null);
      if (updateUrl) {
        syncRouteKeyToUrl(null);
      }
      return { ok: true };
    }

    const summary = this.getRouteSummary(routeId);
    if (!summary && this.availableRoutes().length > 0) {
      const message = `Route '${routeId}' not recognized in manifest.`;
      this.lastError.set(message);
      return { ok: false, reason: 'not-found', message };
    }

    if (!this.networkStatus.isOnline() && !summary?.isCustom) {
      const isCached = await this.offlineDb.isRouteCached(routeId);
      if (!isCached) {
        const routeName = summary?.name || routeId;
        const message = `Internet connection required to download '${routeName}' for the first time.`;
        this.lastError.set(message);
        return { ok: false, reason: 'offline-uncached', message };
      }
    }

    this.activeRouteId.set(routeId);
    this.lastError.set(null);
    this.settings.setSelectedRouteKey(routeId);
    if (updateUrl) {
      syncRouteKeyToUrl(routeId);
    }
    return { ok: true };
  }

  getRouteSummary(routeId: string): RouteSummary | undefined {
    return this.availableRoutes().find((r) => r.id === routeId);
  }
}
