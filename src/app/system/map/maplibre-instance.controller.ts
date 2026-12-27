import * as maplibregl from 'maplibre-gl';
import { AnyTrackPointTuple } from '../../data/math/geo-math';
import { SurfaceInterval } from '../../data/models/physics.model';
import { BreadcrumbPoint, RouteColorMode } from '../../data/models/ride-cockpit.model';
import { Place } from '../../data/models/waypoint.model';
import { resolveBaseHref } from '../http/base-href.interceptor';
import {
  createGpsMarkerElement,
  createPoiMarkerElement,
  createPoiPopupHtml,
  createRiderMarkerElement,
  createRiderPopupHtml,
  filterPlaces,
  getPoiIconConfig
} from './map-dom-elements.factory';

export interface LineStringFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

export interface MapLibreControllerOptions {
  container: HTMLElement;
  style: maplibregl.StyleSpecification;
  center: [number, number]; // [lon, lat]
  zoom: number;
  pitch?: number;
  bearing?: number;
  attributionControl?: false | maplibregl.AttributionControlOptions;
  showNavigationControl?: boolean;
  onZoomEnd?: (zoom: number) => void;
  onDragStart?: () => void;
  onPopupJumpMile?: (mile: number) => void;
  onReady?: () => void;
  padding?: { top: number; bottom: number; left: number; right: number };
}

/**
 * Reusable MapLibre GL lifecycle & layer controller (NOT a singleton — instantiate one per map view).
 *
 * Manages:
 * - Map creation and worker URL configuration via `resolveBaseHref`
 * - `ResizeObserver`, `window` resize listener, and post-init resize timer cleanup on `destroy()`
 * - Race-free style switching via a monotonic style generation counter (`setStyleAndRun`)
 * - Route GeoJSON layers (`raw-route-source`/`raw-route-line`, `route-source`/`route-glow`/`route-main`)
 * - Rider marker, GPS marker, orthogonal projection line, and POI markers
 * - Popup jump event listener binding & unbinding (`bpn-jump-mile`, `td-jump-mile`)
 */
export class MapLibreInstanceController {
  private map: maplibregl.Map | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private initResizeTimer: ReturnType<typeof setTimeout> | null = null;
  private styleGeneration = 0;
  private destroyed = false;
  private pendingStyleCleanup: (() => void) | null = null;

  private riderMarker: maplibregl.Marker | null = null;
  private gpsMarker: maplibregl.Marker | null = null;
  private poiMarkers: maplibregl.Marker[] = [];
  private poiSourcePlaces: Place[] = [];
  private poiFilterCategory = 'all';
  private poiUnit: 'miles' | 'km' = 'miles';
  private renderedPoiKey = '';
  private poiRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  private onPopupJumpMile: ((mile: number) => void) | null = null;
  private popupJumpBound = false;

  private readonly handleWindowResize = (): void => {
    this.map?.resize();
  };

  private readonly handleMapMoveEnd = (): void => {
    if (this.destroyed || !this.poiSourcePlaces.length) return;
    if (this.poiRefreshTimer !== null) {
      clearTimeout(this.poiRefreshTimer);
    }
    this.poiRefreshTimer = setTimeout(() => {
      this.poiRefreshTimer = null;
      this.renderVisiblePoiMarkers();
    }, 100);
  };

  private readonly handlePopupJump = (e: Event): void => {
    const customEvent = e as CustomEvent<number>;
    if (typeof customEvent.detail === 'number' && this.onPopupJumpMile) {
      this.onPopupJumpMile(customEvent.detail);
      if (typeof document !== 'undefined') {
        const popups = document.querySelectorAll('.maplibregl-popup');
        popups.forEach((p) => p.remove());
      }
    }
  };

  getMap(): maplibregl.Map | null {
    return this.map;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  getPoiMarkers(): readonly maplibregl.Marker[] {
    return this.poiMarkers;
  }

  getRiderMarker(): maplibregl.Marker | null {
    return this.riderMarker;
  }

  getGpsMarker(): maplibregl.Marker | null {
    return this.gpsMarker;
  }

  getStyleGeneration(): number {
    return this.styleGeneration;
  }

  init(options: MapLibreControllerOptions): maplibregl.Map {
    this.destroy();
    this.destroyed = false;

    if (typeof maplibregl !== 'undefined' && typeof maplibregl.setWorkerUrl === 'function') {
      maplibregl.setWorkerUrl(resolveBaseHref('/maplibre-gl-worker.mjs'));
    }

    const map = new maplibregl.Map({
      container: options.container,
      style: options.style,
      center: options.center,
      zoom: options.zoom,
      pitch: options.pitch,
      bearing: options.bearing,
      attributionControl: options.attributionControl ?? false
    });
    this.map = map;

    if (options.showNavigationControl !== false) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    }

    if (options.padding && typeof map.setPadding === 'function') {
      map.setPadding(options.padding);
    }

    if (options.onDragStart) {
      map.on('dragstart', () => {
        if (!this.destroyed) {
          options.onDragStart!();
        }
      });
    }

    if (options.onZoomEnd) {
      map.on('zoomend', () => {
        if (!this.destroyed && this.map) {
          options.onZoomEnd!(Math.round(this.map.getZoom()));
        }
      });
    }

    map.on('moveend', this.handleMapMoveEnd);

    if (options.onPopupJumpMile) {
      this.bindPopupJumpListener(options.onPopupJumpMile);
    }

    if (options.onReady) {
      const generation = ++this.styleGeneration;
      if (map.isStyleLoaded()) {
        options.onReady();
      } else {
        this.attachStyleReadyListener(map, generation, options.onReady);
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleWindowResize);
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.destroyed) {
          this.map?.resize();
        }
      });
      this.resizeObserver.observe(options.container);
    }

    this.initResizeTimer = setTimeout(() => {
      this.initResizeTimer = null;
      if (!this.destroyed) {
        this.map?.resize();
      }
    }, 150);

    return map;
  }

  /**
   * Switches the map style and runs `onReady` once the new style finishes loading,
   * canceling any previous pending style callback so out-of-order style loads cannot race.
   */
  setStyleAndRun(styleSpec: maplibregl.StyleSpecification, onReady?: () => void): number {
    const map = this.map;
    const generation = ++this.styleGeneration;
    this.clearPendingStyleListener();

    if (!map || this.destroyed) {
      return generation;
    }

    if (typeof map.setStyle === 'function') {
      map.setStyle(styleSpec);
    }

    if (onReady) {
      this.attachStyleReadyListener(map, generation, onReady);
    }

    return generation;
  }

  /**
   * Executes `action` immediately if the current style is loaded, or once it becomes ready
   * (guarded by the active style generation counter).
   */
  runWhenStyleLoaded(action: () => void): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    if (map.isStyleLoaded()) {
      action();
      return;
    }

    const generation = this.styleGeneration;
    this.attachStyleReadyListener(map, generation, action);
  }

  setLayerVisibility(layerId: string, visible: boolean): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
    }
  }

  /**
   * Draws or updates both raw GPX and road-snapped guidance route GeoJSON layers,
   * enforcing layer order: `raw-route-line` < `route-glow` < `route-main`.
   */
  drawRouteLayers(
    rawPoints: readonly AnyTrackPointTuple[],
    guidancePoints?: readonly AnyTrackPointTuple[],
    hasGuidance = false
  ): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    if (!rawPoints || rawPoints.length < 2) {
      this.clearRouteLayers();
      return;
    }

    const effectiveGuidance =
      guidancePoints && guidancePoints.length >= 2 ? guidancePoints : rawPoints;

    const rawGeojson: LineStringFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: rawPoints.map((p) => [p[1], p[0]])
      }
    };

    const guidanceGeojson: LineStringFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: effectiveGuidance.map((p) => [p[1], p[0]])
      }
    };

    const existingRawSource = map.getSource('raw-route-source') as maplibregl.GeoJSONSource | undefined;
    if (!existingRawSource) {
      map.addSource('raw-route-source', { type: 'geojson', data: rawGeojson });
    } else {
      existingRawSource.setData(rawGeojson);
    }

    if (!map.getLayer('raw-route-line')) {
      const beforeLayerId = map.getLayer('route-glow')
        ? 'route-glow'
        : map.getLayer('route-main')
          ? 'route-main'
          : undefined;
      map.addLayer(
        {
          id: 'raw-route-line',
          type: 'line',
          source: 'raw-route-source',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
            visibility: hasGuidance ? 'visible' : 'none'
          },
          paint: {
            'line-color': '#10b981',
            'line-width': 2.5,
            'line-opacity': 0.6
          }
        },
        beforeLayerId
      );
    } else {
      map.setLayoutProperty('raw-route-line', 'visibility', hasGuidance ? 'visible' : 'none');
    }

    const existingSource = map.getSource('route-source') as maplibregl.GeoJSONSource | undefined;
    if (!existingSource) {
      map.addSource('route-source', { type: 'geojson', data: guidanceGeojson });
    } else {
      existingSource.setData(guidanceGeojson);
    }

    if (!map.getLayer('route-glow')) {
      const beforeLayerId = map.getLayer('route-main') ? 'route-main' : undefined;
      map.addLayer(
        {
          id: 'route-glow',
          type: 'line',
          source: 'route-source',
          layout: {
            'line-cap': 'round',
            'line-join': 'round'
          },
          paint: {
            'line-color': '#0284c7',
            'line-width': 8,
            'line-opacity': 0.4,
            'line-blur': 3
          }
        },
        beforeLayerId
      );
    }

    if (!map.getLayer('route-main')) {
      map.addLayer({
        id: 'route-main',
        type: 'line',
        source: 'route-source',
        layout: {
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': '#38bdf8',
          'line-width': 4.5,
          'line-opacity': 0.95
        }
      });
    }

    if (typeof map.moveLayer === 'function') {
      if (map.getLayer('raw-route-line') && map.getLayer('route-glow')) {
        map.moveLayer('raw-route-line', 'route-glow');
      }
      if (map.getLayer('route-glow') && map.getLayer('route-main')) {
        map.moveLayer('route-glow', 'route-main');
      }
    }
  }

  getRouteBounds(points: readonly AnyTrackPointTuple[]): [[number, number], [number, number]] {
    if (!points || points.length === 0) {
      return [[-180, -90], [180, 90]];
    }
    let minLat = points[0][0];
    let maxLat = points[0][0];
    let minLon = points[0][1];
    let maxLon = points[0][1];
    for (const p of points) {
      if (p[0] < minLat) minLat = p[0];
      if (p[0] > maxLat) maxLat = p[0];
      if (p[1] < minLon) minLon = p[1];
      if (p[1] > maxLon) maxLon = p[1];
    }
    return [[minLon, minLat], [maxLon, maxLat]];
  }

  clearRouteLayers(): void {
    const map = this.map;
    if (map) {
      try {
        if (map.getLayer('route-glow')) map.removeLayer('route-glow');
        if (map.getLayer('route-main')) map.removeLayer('route-main');
        if (map.getLayer('raw-route-line')) map.removeLayer('raw-route-line');
        if (map.getSource('route-source')) map.removeSource('route-source');
        if (map.getSource('raw-route-source')) map.removeSource('raw-route-source');
      } catch {
        // Style may not be ready or layer already removed
      }
    }
    this.removeRiderMarker();
  }

  updateRiderMarker(
    lngLat: [number, number],
    mile: number,
    elevationMeters: number,
    unit: 'miles' | 'km',
    pan = true
  ): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    const popupContent = createRiderPopupHtml(mile, elevationMeters, unit);
    if (!this.riderMarker) {
      const el = createRiderMarkerElement();
      const popup = new maplibregl.Popup({
        className: 'dark-maplibre-popup',
        offset: 15,
        closeButton: false
      }).setHTML(popupContent);

      this.riderMarker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
        subpixelPositioning: true
      })
        .setLngLat(lngLat)
        .setPopup(popup)
        .addTo(map);
    } else {
      this.riderMarker.setLngLat(lngLat);
      this.riderMarker.getPopup()?.setHTML(popupContent);
    }

    if (pan) {
      map.panTo(lngLat, { duration: 300 });
    }
  }

  removeRiderMarker(): void {
    if (this.riderMarker) {
      this.riderMarker.remove();
      this.riderMarker = null;
    }
  }

  updateGpsMarker(lngLat: [number, number], pan = false): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    if (!this.gpsMarker) {
      const el = createGpsMarkerElement();
      this.gpsMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(lngLat)
        .addTo(map);
    } else {
      this.gpsMarker.setLngLat(lngLat);
    }

    if (pan) {
      map.panTo(lngLat, { duration: 300 });
    }
  }

  removeGpsMarker(): void {
    if (this.gpsMarker) {
      this.gpsMarker.remove();
      this.gpsMarker = null;
    }
  }

  /**
   * Draws or updates the orthogonal dashed projection line connecting GPS coordinates
   * to the nearest route point. Always expects explicit `[lon, lat]` tuples.
   */
  updateProjectionLine(
    gpsLngLat: [number, number],
    trailLngLat: [number, number],
    isOffRoute: boolean
  ): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    const lineColor = isOffRoute ? '#f43f5e' : '#38bdf8';
    const projectionGeojson: LineStringFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [gpsLngLat, trailLngLat]
      }
    };

    const existingSource = map.getSource('gps-projection-source') as maplibregl.GeoJSONSource | undefined;
    if (existingSource) {
      existingSource.setData(projectionGeojson);
      if (map.getLayer('gps-projection-line')) {
        map.setPaintProperty('gps-projection-line', 'line-color', lineColor);
      }
    } else {
      map.addSource('gps-projection-source', {
        type: 'geojson',
        data: projectionGeojson
      });

      map.addLayer({
        id: 'gps-projection-line',
        type: 'line',
        source: 'gps-projection-source',
        layout: {
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': lineColor,
          'line-width': 2.5,
          'line-opacity': 0.9,
          'line-dasharray': [2, 2]
        }
      });
    }
  }

  clearProjectionLine(): void {
    const map = this.map;
    if (!map) return;
    try {
      if (map.getLayer('gps-projection-line')) map.removeLayer('gps-projection-line');
      if (map.getSource('gps-projection-source')) map.removeSource('gps-projection-source');
    } catch {
      // Style may not be ready or layer already removed
    }
  }

  updatePoiMarkers(places: Place[], filterCategory: string, unit: 'miles' | 'km'): void {
    this.poiSourcePlaces = places || [];
    this.poiFilterCategory = filterCategory;
    this.poiUnit = unit;
    this.renderVisiblePoiMarkers();
  }

  private renderVisiblePoiMarkers(): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    const filtered = filterPlaces(this.poiSourcePlaces, this.poiFilterCategory);
    if (filtered.length === 0) {
      this.clearPoiMarkers();
      return;
    }

    const visible = this.selectViewportPois(map, filtered);
    const nextKey = `${this.poiFilterCategory}|${this.poiUnit}|${visible.map((p) => p.id).join(',')}`;
    if (nextKey === this.renderedPoiKey && this.poiMarkers.length > 0) {
      return;
    }

    this.clearPoiMarkers();
    this.renderedPoiKey = nextKey;

    for (const place of visible) {
      const lat = place.location?.lat;
      const lon = place.location?.lon;
      if (lat === undefined || lon === undefined) continue;

      const iconConfig = getPoiIconConfig(place);
      const el = createPoiMarkerElement(iconConfig);

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([lon, lat])
        .addTo(map);

      // Build popup HTML lazily on first click instead of allocating 2,000+ popups upfront
      let popupAttached = false;
      el.addEventListener('click', (ev: Event) => {
        if (popupAttached) return;
        popupAttached = true;
        ev.stopPropagation();
        const popup = new maplibregl.Popup({
          className: 'dark-maplibre-popup',
          offset: 15,
          closeButton: true,
          closeOnClick: false
        }).setHTML(createPoiPopupHtml(place, iconConfig, this.poiUnit));
        marker.setPopup(popup);
        marker.togglePopup();
      });

      this.poiMarkers.push(marker);
    }
  }

  private selectViewportPois(map: maplibregl.Map, filtered: Place[]): Place[] {
    const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 10;
    const maxMarkers = zoom >= 11 ? 120 : zoom >= 8 ? 80 : 60;

    let candidates = filtered;
    const maybeBounds = typeof (map as { getBounds?: () => { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number } }).getBounds === 'function'
      ? (map as { getBounds: () => { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number } }).getBounds()
      : null;

    if (maybeBounds) {
      const w = maybeBounds.getWest();
      const e = maybeBounds.getEast();
      const s = maybeBounds.getSouth();
      const n = maybeBounds.getNorth();
      const latPad = Math.max(0.08, Math.abs(n - s) * 0.35);
      const lonPad = Math.max(0.08, Math.abs(e - w) * 0.35);
      const minLat = s - latPad;
      const maxLat = n + latPad;
      const minLon = w - lonPad;
      const maxLon = e + lonPad;

      candidates = filtered.filter((p) => {
        const lat = p.location?.lat;
        const lon = p.location?.lon;
        return (
          typeof lat === 'number' &&
          typeof lon === 'number' &&
          lat >= minLat &&
          lat <= maxLat &&
          lon >= minLon &&
          lon <= maxLon
        );
      });
    }

    if (candidates.length <= maxMarkers) {
      return candidates;
    }

    const priorityOf = (p: Place): number => {
      if (p.category === 'town' || p.type === 'locality') return 0;
      if (p.category === 'bike_shop') return 1;
      if (p.category === 'water') return 2;
      if (p.category === 'grocery' || p.category === 'gas_station') return 3;
      if (p.category === 'campground' || p.category === 'hotel') return 4;
      return 5;
    };

    const sorted = [...candidates].sort((a, b) => priorityOf(a) - priorityOf(b));
    return sorted.slice(0, maxMarkers);
  }

  clearPoiMarkers(): void {
    this.renderedPoiKey = '';
    for (const marker of this.poiMarkers) {
      marker.remove();
    }
    this.poiMarkers = [];
  }

  bindPopupJumpListener(handler: (mile: number) => void): void {
    this.onPopupJumpMile = handler;
    if (typeof window === 'undefined' || this.popupJumpBound) return;
    window.addEventListener('bpn-jump-mile', this.handlePopupJump as EventListener);
    window.addEventListener('td-jump-mile', this.handlePopupJump as EventListener);
    this.popupJumpBound = true;
  }

  unbindPopupJumpListener(): void {
    this.onPopupJumpMile = null;
    if (typeof window === 'undefined' || !this.popupJumpBound) return;
    window.removeEventListener('bpn-jump-mile', this.handlePopupJump as EventListener);
    window.removeEventListener('td-jump-mile', this.handlePopupJump as EventListener);
    this.popupJumpBound = false;
  }

  flyTo(center: [number, number], zoom?: number, duration = 500): void {
    this.map?.flyTo({
      center,
      zoom: zoom ?? this.map.getZoom(),
      duration
    });
  }

  setCenter(center: [number, number]): void {
    this.map?.setCenter(center);
  }

  setZoom(zoom: number): void {
    this.map?.setZoom(zoom);
  }

  getZoom(): number {
    return this.map?.getZoom() ?? 8;
  }

  setPitch(pitch: number): void {
    this.map?.setPitch(pitch);
  }

  setPadding(padding: { top: number; bottom: number; left: number; right: number }): void {
    this.map?.setPadding(padding);
  }

  resize(): void {
    this.map?.resize();
  }

  getContainerHeight(): number {
    return this.map?.getContainer?.()?.clientHeight ?? 0;
  }

  jumpTo(options: {
    center: [number, number];
    bearing: number;
    pitch: number;
    padding?: { top: number; bottom: number; left: number; right: number };
  }): void {
    this.map?.jumpTo(options);
  }

  easeTo(options: {
    center: [number, number];
    bearing: number;
    pitch: number;
    padding?: { top: number; bottom: number; left: number; right: number };
    duration: number;
  }): void {
    this.map?.easeTo({ ...options, easing: (t) => t });
  }

  /**
   * Updates or creates the 3D directional arrow marker oriented along the rider's heading.
   */
  updateDirectionalRiderMarker(lngLat: [number, number], headingDeg: number): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    const normalizedHeading = ((headingDeg % 360) + 360) % 360;

    if (!this.riderMarker) {
      const el = document.createElement('div');
      el.className = 'rider-3d-marker';
      el.innerHTML = `
        <div class="relative flex items-center justify-center w-10 h-10 select-none">
          <div class="absolute w-9 h-9 rounded-full bg-emerald-400/40 animate-ping"></div>
          <div class="relative w-8 h-8 rounded-full bg-slate-950 border-2 border-emerald-400 shadow-xl flex items-center justify-center shadow-emerald-950">
            <div class="rider-arrow flex items-center justify-center">
              <svg class="w-4 h-4 text-emerald-400 drop-shadow" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/>
              </svg>
            </div>
          </div>
        </div>
      `;

      this.riderMarker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
        rotationAlignment: 'map',
        pitchAlignment: 'map',
        subpixelPositioning: true
      })
        .setLngLat(lngLat)
        .setRotation(normalizedHeading)
        .addTo(map);
    } else {
      this.riderMarker.setLngLat(lngLat);
      this.riderMarker.setRotation(normalizedHeading);
    }
  }

  fitBounds(bounds: [[number, number], [number, number]], padding = 30): void {
    this.map?.fitBounds(bounds, { padding });
  }

  /**
   * Renders or toggles the offline corridor GeoJSON polygon beneath the route layers.
   */
  setCorridorGeoJson(geojson: unknown, visible: boolean): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    if (!geojson) {
      try {
        if (map.getLayer('corridor-fill')) map.removeLayer('corridor-fill');
        if (map.getLayer('corridor-outline')) map.removeLayer('corridor-outline');
        if (map.getSource('corridor-source')) map.removeSource('corridor-source');
      } catch {
        // Ignore if already removed
      }
      return;
    }

    const existing = map.getSource('corridor-source') as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(geojson as any);
    } else {
      map.addSource('corridor-source', {
        type: 'geojson',
        data: geojson as any
      });
    }

    const visibility = visible ? 'visible' : 'none';
    const beforeLayerId = map.getLayer('raw-route-line')
      ? 'raw-route-line'
      : map.getLayer('route-glow')
        ? 'route-glow'
        : map.getLayer('route-main')
          ? 'route-main'
          : undefined;

    if (!map.getLayer('corridor-fill')) {
      map.addLayer(
        {
          id: 'corridor-fill',
          type: 'fill',
          source: 'corridor-source',
          layout: { visibility },
          paint: {
            'fill-color': '#10b981',
            'fill-opacity': 0.08
          }
        },
        beforeLayerId
      );
    } else {
      map.setLayoutProperty('corridor-fill', 'visibility', visibility);
    }

    if (!map.getLayer('corridor-outline')) {
      map.addLayer(
        {
          id: 'corridor-outline',
          type: 'line',
          source: 'corridor-source',
          layout: { visibility },
          paint: {
            'line-color': '#10b981',
            'line-width': 1,
            'line-opacity': 0.35,
            'line-dasharray': [3, 3]
          }
        },
        beforeLayerId
      );
    } else {
      map.setLayoutProperty('corridor-outline', 'visibility', visibility);
    }
  }

  /**
   * Colors the route line by standard blue, terrain surface, or elevation grade.
   */
  setRouteColorMode(
    mode: RouteColorMode,
    rawPoints: readonly AnyTrackPointTuple[],
    guidancePoints?: readonly AnyTrackPointTuple[],
    surfaceIntervals: readonly SurfaceInterval[] = []
  ): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    const clearColoredLayer = () => {
      try {
        if (map.getLayer('route-colored-line')) map.removeLayer('route-colored-line');
        if (map.getSource('route-colored-source')) map.removeSource('route-colored-source');
      } catch {
        // Ignore if already removed
      }
    };

    if (mode === 'standard') {
      clearColoredLayer();
      this.setLayerVisibility('route-main', true);
      return;
    }

    const effective = guidancePoints && guidancePoints.length >= 2 ? guidancePoints : rawPoints;
    if (!effective || effective.length < 2) {
      clearColoredLayer();
      return;
    }

    const features: {
      type: 'Feature';
      properties: { color: string };
      geometry: { type: 'LineString'; coordinates: [number, number][] };
    }[] = [];

    let surfIdx = 0;
    const getSurfaceColor = (km: number): string => {
      while (surfIdx < surfaceIntervals.length - 1 && km > surfaceIntervals[surfIdx][1]) {
        surfIdx++;
      }
      const surf = (surfaceIntervals[surfIdx]?.[3] || '').toLowerCase();
      if (['asphalt', 'paved', 'concrete'].includes(surf)) return '#94a3b8';
      if (['compacted', 'fine_gravel', 'gravel'].includes(surf)) return '#f59e0b';
      if (['dirt', 'earth', 'ground', 'unpaved', 'rock', 'scree', 'sand'].includes(surf)) return '#f97316';
      return '#38bdf8';
    };

    const getGradeColor = (gradePct: number): string => {
      if (gradePct >= 12) return '#ef4444';
      if (gradePct >= 8) return '#f97316';
      if (gradePct >= 4) return '#eab308';
      if (gradePct < -4) return '#06b6d4';
      return '#10b981';
    };

    let currentColor = '';
    let currentCoords: [number, number][] = [];

    for (let i = 0; i < effective.length - 1; i++) {
      const p1 = effective[i];
      const p2 = effective[i + 1];
      let color: string;
      if (mode === 'surface') {
        color = getSurfaceColor(p1[3]);
      } else {
        const distM = (p2[3] - p1[3]) * 1000;
        const gradePct = distM >= 1 ? ((p2[2] - p1[2]) / distM) * 100 : 0;
        color = getGradeColor(gradePct);
      }

      if (color !== currentColor) {
        if (currentCoords.length >= 2) {
          features.push({
            type: 'Feature',
            properties: { color: currentColor },
            geometry: { type: 'LineString', coordinates: currentCoords }
          });
        }
        currentColor = color;
        currentCoords = [
          [p1[1], p1[0]],
          [p2[1], p2[0]]
        ];
      } else {
        currentCoords.push([p2[1], p2[0]]);
      }
    }

    if (currentCoords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { color: currentColor },
        geometry: { type: 'LineString', coordinates: currentCoords }
      });
    }

    const fc = { type: 'FeatureCollection' as const, features };
    const existing = map.getSource('route-colored-source') as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(fc as any);
    } else {
      map.addSource('route-colored-source', {
        type: 'geojson',
        data: fc as any
      });
    }

    if (!map.getLayer('route-colored-line')) {
      map.addLayer({
        id: 'route-colored-line',
        type: 'line',
        source: 'route-colored-source',
        layout: {
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 4.5,
          'line-opacity': 0.95
        }
      });
    }

    this.setLayerVisibility('route-main', false);
  }

  /**
   * Renders or clears the recorded live GPS breadcrumb trail.
   */
  setBreadcrumbTrail(points: readonly BreadcrumbPoint[]): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    if (!points || points.length < 2) {
      try {
        if (map.getLayer('breadcrumb-trail-line')) map.removeLayer('breadcrumb-trail-line');
        if (map.getSource('breadcrumb-trail-source')) map.removeSource('breadcrumb-trail-source');
      } catch {
        // Ignore if already removed
      }
      return;
    }

    const geojson: LineStringFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: points.map((p) => [p.lon, p.lat])
      }
    };

    const existing = map.getSource('breadcrumb-trail-source') as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(geojson as any);
    } else {
      map.addSource('breadcrumb-trail-source', {
        type: 'geojson',
        data: geojson as any
      });
    }

    if (!map.getLayer('breadcrumb-trail-line')) {
      map.addLayer({
        id: 'breadcrumb-trail-line',
        type: 'line',
        source: 'breadcrumb-trail-source',
        layout: {
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': '#f59e0b',
          'line-width': 3,
          'line-opacity': 0.9
        }
      });
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.styleGeneration++;
    this.clearPendingStyleListener();

    if (this.initResizeTimer !== null) {
      clearTimeout(this.initResizeTimer);
      this.initResizeTimer = null;
    }

    if (this.poiRefreshTimer !== null) {
      clearTimeout(this.poiRefreshTimer);
      this.poiRefreshTimer = null;
    }

    if (this.map) {
      this.map.off('moveend', this.handleMapMoveEnd);
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleWindowResize);
    }
    this.unbindPopupJumpListener();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.poiSourcePlaces = [];
    this.removeGpsMarker();
    this.clearProjectionLine();
    this.clearRouteLayers();
    this.clearPoiMarkers();

    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }

  private clearPendingStyleListener(): void {
    if (this.pendingStyleCleanup) {
      this.pendingStyleCleanup();
      this.pendingStyleCleanup = null;
    }
  }

  private attachStyleReadyListener(
    map: maplibregl.Map,
    generation: number,
    callback: () => void
  ): void {
    this.clearPendingStyleListener();

    let executed = false;
    const cleanup = () => {
      map.off('style.load', onReady);
      map.off('styledata', onReady);
      map.off('load', onReady);
      if (this.pendingStyleCleanup === cleanup) {
        this.pendingStyleCleanup = null;
      }
    };

    const onReady = () => {
      if (executed) return;
      executed = true;
      cleanup();
      if (this.destroyed || this.styleGeneration !== generation) {
        return;
      }
      callback();
    };

    this.pendingStyleCleanup = cleanup;
    map.once('style.load', onReady);
    map.once('styledata', onReady);
    map.once('load', onReady);
  }
}
