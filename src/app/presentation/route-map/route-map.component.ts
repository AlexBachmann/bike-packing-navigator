import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  inject,
  input,
  output,
  untracked,
  viewChild
} from '@angular/core';
import { GpsState } from '../../data/models/waypoint.model';
import { MapStyle } from '../../data/models/settings.model';
import { MapLibreInstanceController } from '../../system/map/maplibre-instance.controller';
import {
  MapRenderMode,
  RouteMapViewModel
} from '../../features/route-map/route-map.viewmodel';
import { RouteMapControlsComponent } from './route-map-controls.component';
import { RouteMapPoiFilterComponent } from './route-map-poi-filter.component';
import { RouteMapStatusPillComponent } from './route-map-status-pill.component';

@Component({
  selector: 'app-route-map',
  standalone: true,
  imports: [
    RouteMapPoiFilterComponent,
    RouteMapControlsComponent,
    RouteMapStatusPillComponent
  ],
  providers: [RouteMapViewModel],
  templateUrl: './route-map.component.html',
  styleUrl: './route-map.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RouteMapComponent implements AfterViewInit, OnDestroy {
  readonly vm = inject(RouteMapViewModel);

  readonly currentMile = input<number>(0);
  readonly unit = input<'miles' | 'km'>('miles');
  readonly gpsState = input<GpsState | null>(null);

  readonly selectMile = output<number>();

  readonly mapContainer = viewChild<ElementRef<HTMLDivElement>>('mapContainer');

  private readonly mapController = new MapLibreInstanceController();
  private destroyed = false;

  constructor() {
    effect(() => {
      this.vm.bindInputs(this.currentMile(), this.unit(), this.gpsState());
    });

    effect(() => {
      const loc = this.vm.riderLocation();
      const mile = this.vm.currentMile();
      const u = this.vm.unit();
      if (!this.mapController.getMap()) return;

      untracked(() => {
        if (!loc) {
          this.mapController.removeRiderMarker();
          return;
        }
        const [lat, lon, ele] = loc;
        this.mapController.updateRiderMarker([lon, lat], mile, ele, u, true);
      });
    });

    effect(() => {
      const gps = this.vm.gpsState();
      if (!this.mapController.getMap()) return;
      untracked(() => this.syncGpsDisplay(gps));
    });

    effect(() => {
      const places = this.vm.routeService.places();
      const filter = this.vm.activePoiFilter();
      const u = this.vm.unit();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.updatePoiMarkers(places, filter, u);
      });
    });

    effect(() => {
      const style = this.vm.settings.mapStyle();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        if (this.vm.activeMapMode() === 'vector') {
          void this.applyMapRenderer('vector', style);
        } else {
          this.setBaseTileLayer(style);
        }
      });
    });

    effect(() => {
      this.vm.settings.mapRenderer();
      this.vm.activeRouteId();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        void this.checkAndApplyRenderer();
      });
    });

    effect(() => {
      const raw = this.vm.routeService.trackPoints();
      const guidance = this.vm.routeService.guidanceTrackPoints();
      const hasGuidance = this.vm.routeService.hasGuidanceTrack();
      if (!this.mapController.getMap()) return;

      untracked(() => {
        if (raw.length >= 2 || guidance.length >= 2) {
          this.mapController.runWhenStyleLoaded(() => {
            this.mapController.drawRouteLayers(raw, guidance, hasGuidance);
            this.mapController.setRouteColorMode(
              this.vm.routeColorMode(),
              raw,
              guidance,
              this.vm.etaPhysics.surfaceIntervals()
            );
          });
        } else {
          this.mapController.clearRouteLayers();
        }
      });
    });

    effect(() => {
      const geojson = this.vm.routeService.corridorGeoJson();
      const visible = this.vm.showCorridor();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.runWhenStyleLoaded(() => {
          this.mapController.setCorridorGeoJson(geojson, visible);
        });
      });
    });

    effect(() => {
      const colorMode = this.vm.routeColorMode();
      const surfaces = this.vm.etaPhysics.surfaceIntervals();
      const raw = this.vm.routeService.trackPoints();
      const guidance = this.vm.routeService.guidanceTrackPoints();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.runWhenStyleLoaded(() => {
          this.mapController.setRouteColorMode(colorMode, raw, guidance, surfaces);
        });
      });
    });

    effect(() => {
      const breadcrumbs = this.vm.recordedPoints();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.runWhenStyleLoaded(() => {
          this.mapController.setBreadcrumbTrail(breadcrumbs);
        });
      });
    });
  }

  ngAfterViewInit(): void {
    if (typeof window === 'undefined') return;
    const container = this.mapContainer()?.nativeElement;
    if (!container) return;

    void this.initMap(container);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.mapController.destroy();
  }

  toggleMapStyle(): void {
    this.vm.toggleMapStyle();
  }

  async toggleMapMode(): Promise<void> {
    const nextMode = this.vm.toggleMapMode();
    if (nextMode) {
      await this.applyMapRenderer(nextMode, this.vm.mapStyle());
    }
  }

  async downloadActiveRouteVector(): Promise<void> {
    const mode = await this.vm.downloadActiveRouteVector();
    if (mode === 'vector') {
      await this.applyMapRenderer('vector', this.vm.mapStyle());
    }
  }

  centerOnRider(): void {
    const coords = this.vm.riderLocation();
    if (!coords) return;
    const zoom = this.mapController.getZoom() || this.vm.settings.mapZoomLevel() || 10;
    this.mapController.flyTo([coords[1], coords[0]], zoom, 500);
  }

  fitFullRoute(): void {
    const guidance = this.vm.routeService.guidanceTrackPoints();
    const pts = guidance.length > 0 ? guidance : this.vm.routeService.trackPoints();
    if (!pts.length) return;
    const bounds = this.mapController.getRouteBounds(pts);
    this.mapController.fitBounds(bounds, 30);
  }

  setPoiFilter(category: string): void {
    this.vm.setPoiFilter(category);
  }

  private async initMap(container: HTMLElement): Promise<void> {
    const resolved = await this.vm.resolveInitialMode();
    if (this.destroyed || !container.isConnected) return;

    const styleSpec = await this.vm.resolveStyleSpec(
      resolved.mode,
      resolved.style,
      resolved.routeId,
      resolved.isVectorCached
    );
    if (this.destroyed || !container.isConnected) return;

    const points = this.vm.routeService.trackPoints();
    const initialCoords = this.vm.riderLocation();
    let initialCenter: [number, number] = [-115.56, 51.16];
    if (initialCoords) {
      initialCenter = [initialCoords[1], initialCoords[0]];
    } else if (points.length > 0) {
      initialCenter = [points[0][1], points[0][0]];
    }
    const initialZoom = this.vm.settings.mapZoomLevel() || 8;

    this.mapController.init({
      container,
      style: styleSpec,
      center: initialCenter,
      zoom: initialZoom,
      attributionControl: false,
      showNavigationControl: true,
      onZoomEnd: (zoom) => this.vm.settings.setMapZoomLevel(zoom),
      onPopupJumpMile: (mile) => this.selectMile.emit(mile),
      onReady: () => this.syncAllOverlays(resolved.mode, resolved.style)
    });
  }

  private async checkAndApplyRenderer(): Promise<void> {
    const resolved = await this.vm.checkRouteCacheAndApplyRenderer(false);
    if (this.destroyed || !this.mapController.getMap()) return;

    if (resolved.shouldReloadStyle) {
      await this.applyMapRenderer(resolved.mode, resolved.style);
    } else if (resolved.mode === 'raster') {
      this.setBaseTileLayer(resolved.style);
    }
  }

  private async applyMapRenderer(mode: MapRenderMode, style: MapStyle): Promise<void> {
    if (!this.mapController.getMap()) return;
    const spec = await this.vm.resolveStyleSpec(
      mode,
      style,
      this.vm.activeRouteId(),
      this.vm.isVectorCached()
    );
    if (this.destroyed || !this.mapController.getMap()) return;

    this.mapController.setStyleAndRun(spec, () => this.syncAllOverlays(mode, style));
  }

  private syncAllOverlays(mode: MapRenderMode, style: MapStyle): void {
    if (mode === 'raster') {
      this.setBaseTileLayer(style);
    }

    const raw = this.vm.routeService.trackPoints();
    const guidance = this.vm.routeService.guidanceTrackPoints();
    const hasGuidance = this.vm.routeService.hasGuidanceTrack();
    if (raw.length >= 2 || guidance.length >= 2) {
      this.mapController.drawRouteLayers(raw, guidance, hasGuidance);
      this.mapController.setRouteColorMode(
        this.vm.routeColorMode(),
        raw,
        guidance,
        this.vm.etaPhysics.surfaceIntervals()
      );
    }

    this.mapController.setCorridorGeoJson(
      this.vm.routeService.corridorGeoJson(),
      this.vm.showCorridor()
    );
    this.mapController.setBreadcrumbTrail(this.vm.recordedPoints());

    const loc = this.vm.riderLocation();
    if (loc) {
      this.mapController.updateRiderMarker([loc[1], loc[0]], this.vm.currentMile(), loc[2], this.vm.unit(), false);
    }

    this.syncGpsDisplay(this.vm.gpsState());
    this.mapController.updatePoiMarkers(
      this.vm.routeService.places(),
      this.vm.activePoiFilter(),
      this.vm.unit()
    );
  }

  private setBaseTileLayer(style: MapStyle): void {
    const isDark = style === 'dark';
    this.mapController.runWhenStyleLoaded(() => {
      this.mapController.setLayerVisibility('esri-dark-base-layer', isDark);
      this.mapController.setLayerVisibility('esri-dark-ref-layer', isDark);
      this.mapController.setLayerVisibility('esri-topo-layer', !isDark);
    });
  }

  private syncGpsDisplay(gps: GpsState | null): void {
    if (!gps || !gps.enabled || gps.latitude === null || gps.longitude === null) {
      this.mapController.removeGpsMarker();
      this.mapController.clearProjectionLine();
      return;
    }

    const gpsLngLat: [number, number] = [gps.longitude, gps.latitude];
    this.mapController.updateGpsMarker(gpsLngLat, !!gps.projection?.isOffRoute);

    if (gps.projection?.nearestPointOnTrail) {
      const trailLngLat: [number, number] = [
        gps.projection.nearestPointOnTrail.lon,
        gps.projection.nearestPointOnTrail.lat
      ];
      const isOffRoute = gps.projection.isOffRoute;
      this.mapController.runWhenStyleLoaded(() => {
        this.mapController.updateProjectionLine(gpsLngLat, trailLngLat, isOffRoute);
      });
    } else {
      this.mapController.clearProjectionLine();
    }
  }
}
