import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { interpolateTrackPointAtMile } from '../../data/math/geo-math';
import { serializeRouteToGpx } from '../../data/math/gpx-io';
import { RouteColorMode } from '../../data/models/ride-cockpit.model';
import { MapStyle } from '../../data/models/settings.model';
import { GpsState, Place } from '../../data/models/waypoint.model';
import { FileIoService } from '../../system/hardware/file-io.service';
import { filterPlaces } from '../../system/map/map-dom-elements.factory';
import { getRasterBaselineStyle, getVectorStyleSpec } from '../../system/map/map-styles.factory';
import { PmtilesStorageService } from '../../system/pmtiles/pmtiles-storage.service';
import { RideRecordingService } from '../../framework/navigation/ride-recording.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';

export type MapRenderMode = 'vector' | 'raster';

export interface ResolvedMapStyleState {
  mode: MapRenderMode;
  style: MapStyle;
  isVectorCached: boolean;
  routeId: string | null;
}

/**
 * Component-scoped ViewModel for the 2D Route Map view.
 * Coordinates PMTiles cache resolution (awaiting `pmtilesStorage.ready`), persisted POI filter,
 * corridor coverage overlay, route surface/grade color mode, live breadcrumb trail,
 * GPX export, and single-shot renderer/style decisions.
 */
@Injectable()
export class RouteMapViewModel implements OnDestroy {
  readonly routeService = inject(RouteDataService);
  readonly routeManifest = inject(RouteManifestService, { optional: true });
  readonly etaPhysics = inject(EtaPhysicsService);
  readonly settings = inject(SettingsService);
  readonly pmtilesStorage = inject(PmtilesStorageService);
  readonly rideRecording = inject(RideRecordingService);
  readonly fileIo = inject(FileIoService);
  readonly toast = inject(ToastService, { optional: true });

  readonly currentMile = signal<number>(0);
  readonly unit = signal<'miles' | 'km'>('miles');
  readonly gpsState = signal<GpsState | null>(null);

  readonly mapStyle = this.settings.mapStyle;
  readonly activeMapMode = signal<MapRenderMode>('raster');
  readonly isVectorCached = signal<boolean>(false);
  readonly activePoiFilter = signal<string>(this.settings.persistedMapPoiFilter() || 'all');
  readonly showCorridor = signal<boolean>(false);
  readonly routeColorMode = signal<RouteColorMode>('standard');
  readonly recordedPoints = this.rideRecording.points;

  private destroyed = false;
  private resolutionSeq = 0;

  readonly activeRouteId = computed<string | null>(() => {
    return this.routeService.activeRouteId() || this.settings.selectedRouteKey() || null;
  });

  readonly isDownloading = computed<boolean>(() => {
    const id = this.activeRouteId();
    return id ? this.pmtilesStorage.isDownloading(id) : false;
  });

  readonly downloadPercentage = computed<number>(() => {
    const id = this.activeRouteId();
    return id ? this.pmtilesStorage.getDownloadProgress(id)?.percentage || 0 : 0;
  });

  readonly activeRouteSizeEstimate = computed<string>(() => {
    const id = this.activeRouteId();
    return id ? this.pmtilesStorage.getEstimatedSize(id) : '~15 MB';
  });

  readonly riderLocation = computed<[number, number, number] | null>(() => {
    const rawPts = this.routeService.trackPoints();
    const guidance = this.routeService.guidanceTrackPoints();
    const pts = guidance.length > 0 ? guidance : rawPts;
    if (!pts.length) return null;

    const rawTotal = rawPts.length > 0 ? rawPts[rawPts.length - 1][4] : undefined;
    const pt = interpolateTrackPointAtMile(this.currentMile(), pts, rawTotal);
    return pt ? [pt.lat, pt.lon, pt.ele] : null;
  });

  readonly filteredPlaces = computed<Place[]>(() => {
    return filterPlaces(this.routeService.places(), this.activePoiFilter());
  });

  constructor() {
    effect(() => {
      const routeId = this.activeRouteId();
      if (routeId) {
        untracked(() => {
          void this.rideRecording.loadRoute(routeId);
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
  }

  bindInputs(currentMile: number, unit: 'miles' | 'km', gpsState: GpsState | null): void {
    this.currentMile.set(currentMile);
    this.unit.set(unit);
    this.gpsState.set(gpsState);
  }

  setPoiFilter(category: string): void {
    const next = category || 'all';
    this.activePoiFilter.set(next);
    this.settings.setPersistedMapPoiFilter(next);
  }

  toggleCorridor(): void {
    this.showCorridor.update((v) => !v);
  }

  setRouteColorMode(mode: RouteColorMode): void {
    this.routeColorMode.set(mode);
  }

  cycleRouteColorMode(): RouteColorMode {
    const cur = this.routeColorMode();
    const next: RouteColorMode =
      cur === 'standard' ? 'surface' : cur === 'surface' ? 'grade' : 'standard';
    this.routeColorMode.set(next);
    return next;
  }

  exportActiveRouteGpx(): boolean {
    const guidance = this.routeService.guidanceTrackPoints();
    const raw = this.routeService.trackPoints();
    const pts = guidance.length >= 2 ? guidance : raw;
    if (!pts.length) {
      this.toast?.showWarning('No route track loaded to export.');
      return false;
    }
    const routeName = this.routeManifest?.activeRouteSummary()?.name || this.activeRouteId() || 'Route';
    const gpx = serializeRouteToGpx(routeName, pts);
    const slug = (this.activeRouteId() || 'route').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    const ok = this.fileIo.downloadTextFile(`${slug}.gpx`, gpx, 'application/gpx+xml');
    if (ok) {
      this.toast?.showSuccess(`Exported ${routeName} GPX`);
    }
    return ok;
  }

  async resolveStyleSpec(mode: MapRenderMode, style: MapStyle, routeId: string | null, isCached: boolean) {
    if (mode === 'vector' && routeId) {
      return getVectorStyleSpec(style, routeId, this.pmtilesStorage, isCached);
    }
    return getRasterBaselineStyle(style);
  }

  toggleMapStyle(): MapStyle {
    this.settings.toggleMapStyle();
    return this.settings.mapStyle();
  }

  /**
   * Awaits PMTiles startup readiness once and resolves the initial render mode & style
   * so the map initializes with the correct style in a single pass.
   */
  async resolveInitialMode(): Promise<ResolvedMapStyleState> {
    const seq = ++this.resolutionSeq;
    const routeId = this.activeRouteId();
    await this.pmtilesStorage.ready;

    const cached = routeId ? await this.pmtilesStorage.isRouteCached(routeId) : false;
    const mode: MapRenderMode =
      cached && this.settings.mapRenderer() === 'auto' ? 'vector' : 'raster';

    if (!this.destroyed && seq === this.resolutionSeq) {
      this.isVectorCached.set(cached);
      this.activeMapMode.set(mode);
    }

    return {
      mode,
      style: this.settings.mapStyle(),
      isVectorCached: cached,
      routeId
    };
  }

  /**
   * Checks route cache after awaiting `pmtilesStorage.ready` and returns the target state
   * together with whether the caller should reload the MapLibre style.
   */
  async checkRouteCacheAndApplyRenderer(
    forceStyleReload = false
  ): Promise<ResolvedMapStyleState & { shouldReloadStyle: boolean }> {
    const seq = ++this.resolutionSeq;
    const routeId = this.activeRouteId();
    const previousMode = this.activeMapMode();

    await this.pmtilesStorage.ready;
    const cached = routeId ? await this.pmtilesStorage.isRouteCached(routeId) : false;
    const targetMode: MapRenderMode =
      cached && this.settings.mapRenderer() === 'auto' ? 'vector' : 'raster';

    const isLatest = !this.destroyed && seq === this.resolutionSeq;
    if (isLatest) {
      this.isVectorCached.set(cached);
      this.activeMapMode.set(targetMode);
    }

    return {
      mode: targetMode,
      style: this.settings.mapStyle(),
      isVectorCached: cached,
      routeId,
      shouldReloadStyle: isLatest && (targetMode !== previousMode || forceStyleReload)
    };
  }

  toggleMapMode(): MapRenderMode | null {
    if (!this.isVectorCached()) return null;
    const nextMode: MapRenderMode = this.activeMapMode() === 'vector' ? 'raster' : 'vector';
    this.settings.setMapRenderer(nextMode === 'vector' ? 'auto' : 'raster');
    this.activeMapMode.set(nextMode);
    this.toast?.show(
      nextMode === 'raster' ? 'Switched to Raster Map' : 'Switched to Vector Map',
      'info'
    );
    return nextMode;
  }

  async downloadActiveRouteVector(): Promise<MapRenderMode | null> {
    const routeId = this.activeRouteId();
    if (!routeId) return null;

    try {
      await this.pmtilesStorage.downloadRoute(routeId);
      if (this.destroyed) return null;

      this.isVectorCached.set(true);
      if (this.settings.mapRenderer() === 'auto') {
        this.activeMapMode.set('vector');
        this.toast?.showSuccess('Vector map downloaded and active!');
        return 'vector';
      }

      this.toast?.showSuccess('Vector map downloaded (forced raster mode active in Settings)');
      return 'raster';
    } catch (err) {
      console.error('[RouteMap] Failed to download vector map:', err);
      this.toast?.showError('Failed to download vector map');
      return null;
    }
  }
}
