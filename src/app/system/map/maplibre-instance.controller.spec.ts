import { vi } from 'vitest';

const listenersByMap = new Map<string, Map<string, Set<() => void>>>();
let mapIdCounter = 0;

function createMockMap() {
  const id = `map-${++mapIdCounter}`;
  const events = new Map<string, Set<() => void>>();
  listenersByMap.set(id, events);

  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const layers = new Map<string, Record<string, unknown>>();

  const addListener = (event: string, fn: () => void) => {
    if (!events.has(event)) events.set(event, new Set());
    events.get(event)!.add(fn);
  };
  const removeListener = (event: string, fn: () => void) => {
    events.get(event)?.delete(fn);
  };

  const mockMap = {
    __id: id,
    addControl: vi.fn(),
    on: vi.fn(addListener),
    once: vi.fn(addListener),
    off: vi.fn(removeListener),
    emit: (event: string) => {
      for (const fn of Array.from(events.get(event) ?? [])) {
        fn();
      }
    },
    isStyleLoaded: vi.fn(() => false),
    setStyle: vi.fn(),
    getZoom: vi.fn(() => 9),
    resize: vi.fn(),
    panTo: vi.fn(),
    flyTo: vi.fn(),
    fitBounds: vi.fn(),
    getSource: vi.fn((name: string) => sources.get(name)),
    addSource: vi.fn((name: string, spec: { data: unknown }) => {
      sources.set(name, { setData: vi.fn((d) => { spec.data = d; }) });
    }),
    removeSource: vi.fn((name: string) => sources.delete(name)),
    getLayer: vi.fn((name: string) => layers.get(name)),
    addLayer: vi.fn((layer: { id: string }) => layers.set(layer.id, layer)),
    removeLayer: vi.fn((name: string) => layers.delete(name)),
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
    moveLayer: vi.fn(),
    remove: vi.fn(),
    sources,
    layers
  };
  return mockMap;
}

const createdMaps: ReturnType<typeof createMockMap>[] = [];
let popupInstancesCreated = 0;

vi.mock('maplibre-gl', () => {
  return {
    setWorkerUrl: vi.fn(),
    Map: class {
      constructor() {
        const m = createMockMap();
        createdMaps.push(m);
        return m;
      }
    },
    NavigationControl: class {},
    Marker: class {
      element?: HTMLElement;
      constructor(opts?: { element?: HTMLElement }) {
        this.element = opts?.element;
      }
      remove = vi.fn();
      setLngLat = vi.fn(() => this);
      setPopup = vi.fn(() => this);
      togglePopup = vi.fn(() => this);
      getPopup = vi.fn(() => ({ setHTML: vi.fn() }));
      addTo = vi.fn(() => this);
    },
    Popup: class {
      constructor() {
        popupInstancesCreated++;
      }
      setHTML = vi.fn(() => this);
    }
  };
});

import { MapLibreInstanceController } from './maplibre-instance.controller';

describe('MapLibreInstanceController', () => {
  beforeEach(() => {
    createdMaps.length = 0;
    listenersByMap.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('prevents stale style callbacks from firing after a newer setStyleAndRun()', () => {
    const controller = new MapLibreInstanceController();
    const container = document.createElement('div');
    const onReadyInit = vi.fn();
    controller.init({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [-115, 51],
      zoom: 8,
      onReady: onReadyInit
    });

    const map = createdMaps[0];
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    controller.setStyleAndRun({ version: 8, sources: {}, layers: [] }, cb1);
    controller.setStyleAndRun({ version: 8, sources: {}, layers: [] }, cb2);

    map.emit('style.load');

    expect(onReadyInit).not.toHaveBeenCalled();
    expect(cb1).not.toHaveBeenCalled();
    expect(cb2).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('clears timers, removes listeners, clears route layers, and calls map.remove() on destroy()', () => {
    const controller = new MapLibreInstanceController();
    const container = document.createElement('div');
    const onJump = vi.fn();
    controller.init({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [10, 48],
      zoom: 8,
      onPopupJumpMile: onJump
    });

    const map = createdMaps[0];
    controller.drawRouteLayers(
      [[48, 10, 500, 0, 0], [48.1, 10.1, 600, 10, 6.21]],
      undefined,
      false
    );
    expect(map.layers.has('raw-route-line')).toBe(true);
    expect(map.layers.has('route-glow')).toBe(true);
    expect(map.layers.has('route-main')).toBe(true);

    // Explicit [lon, lat] projection line works in Europe (positive lon) without swapping
    controller.updateProjectionLine([10.05, 48.05], [10.06, 48.06], false);
    expect(map.sources.has('gps-projection-source')).toBe(true);

    controller.destroy();
    expect(controller.isDestroyed()).toBe(true);
    expect(map.remove).toHaveBeenCalledTimes(1);

    // Advancing timer after destroy must not call resize on removed map
    vi.advanceTimersByTime(500);
    expect(map.resize).not.toHaveBeenCalled();

    // Unbound popup listener must not fire after destroy
    window.dispatchEvent(new CustomEvent('bpn-jump-mile', { detail: 42 }));
    expect(onJump).not.toHaveBeenCalled();
  });

  it('supports corridor polygon, surface/grade color modes, and breadcrumb trail layers', () => {
    const controller = new MapLibreInstanceController();
    const container = document.createElement('div');
    controller.init({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [-105, 40],
      zoom: 10
    });

    const map = createdMaps[0];
    const pts: [number, number, number, number, number][] = [
      [40.0, -105.0, 1500, 0, 0],
      [40.01, -105.0, 1600, 1, 0.62],
      [40.02, -105.0, 1580, 2, 1.24]
    ];
    controller.drawRouteLayers(pts, undefined, false);

    controller.setCorridorGeoJson({ type: 'FeatureCollection', features: [] }, true);
    expect(map.layers.has('corridor-fill')).toBe(true);
    expect(map.layers.has('corridor-outline')).toBe(true);

    controller.setRouteColorMode('surface', pts, undefined, [[0, 1, 'primary', 'asphalt', 'grade1'], [1, 2, 'track', 'dirt', 'grade4']]);
    expect(map.layers.has('route-colored-line')).toBe(true);

    controller.setRouteColorMode('grade', pts);
    expect(map.layers.has('route-colored-line')).toBe(true);

    controller.setRouteColorMode('standard', pts);
    expect(map.layers.has('route-colored-line')).toBe(false);

    controller.setBreadcrumbTrail([
      { lat: 40.0, lon: -105.0, timestamp: 1 },
      { lat: 40.01, lon: -105.01, timestamp: 2 }
    ]);
    expect(map.layers.has('breadcrumb-trail-line')).toBe(true);

    controller.destroy();
  });

  it('culls off-screen POI DOM markers by viewport bounds and creates popups lazily on click', () => {
    popupInstancesCreated = 0;
    const controller = new MapLibreInstanceController();
    const container = document.createElement('div');
    controller.init({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [-114.9, 50.0],
      zoom: 16
    });

    const map = createdMaps[0] as ReturnType<typeof createMockMap> & {
      getBounds?: () => { getWest: () => number; getEast: () => number; getSouth: () => number; getNorth: () => number };
    };
    map.getZoom = vi.fn(() => 16);
    map.getBounds = vi.fn(() => ({
      getWest: () => -115.0,
      getEast: () => -114.8,
      getSouth: () => 49.9,
      getNorth: () => 50.1
    }));

    controller.updatePoiMarkers(
      [
        {
          id: 'near-1',
          name: 'Elkford Market',
          category: 'grocery',
          type: 'supermarket',
          is_in_town: true,
          location: { lat: 50.0, lon: -114.9 },
          distance_to_trail_km: 0,
          route_km: 159.8,
          route_mile: 99.3
        },
        {
          id: 'far-1',
          name: 'Antelope Wells',
          category: 'town',
          type: 'locality',
          is_in_town: true,
          location: { lat: 31.3, lon: -108.5 },
          distance_to_trail_km: 0,
          route_km: 4311,
          route_mile: 2679
        }
      ],
      'all',
      'km'
    );

    const markers = controller.getPoiMarkers() as unknown as Array<{
      element?: HTMLElement;
      setPopup: ReturnType<typeof vi.fn>;
      togglePopup: ReturnType<typeof vi.fn>;
    }>;
    expect(markers.length).toBe(1);
    expect(popupInstancesCreated).toBe(0);

    // Lazy popup creation on first click
    markers[0].element?.click();
    expect(popupInstancesCreated).toBe(1);
    expect(markers[0].setPopup).toHaveBeenCalledTimes(1);
    expect(markers[0].togglePopup).toHaveBeenCalledTimes(1);

    controller.destroy();
  });
});
