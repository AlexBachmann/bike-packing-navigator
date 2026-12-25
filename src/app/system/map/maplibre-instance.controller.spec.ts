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
      remove = vi.fn();
      setLngLat = vi.fn(() => this);
      setPopup = vi.fn(() => this);
      getPopup = vi.fn(() => ({ setHTML: vi.fn() }));
      addTo = vi.fn(() => this);
    },
    Popup: class {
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
});
