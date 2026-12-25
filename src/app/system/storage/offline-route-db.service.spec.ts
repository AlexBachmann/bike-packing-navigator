import { OfflineRouteDbService } from './offline-route-db.service';
import { RouteDataPackage } from '../../data/models/route.model';

function createPackage(routeId: string, overrides: Partial<RouteDataPackage> = {}): RouteDataPackage {
  return {
    routeId,
    track: {
      total_km: 10,
      total_miles: 6.21,
      points: [
        [40, -105, 1600, 0, 0],
        [40.1, -105.1, 1700, 10, 6.21]
      ]
    },
    places: [],
    surfaces: [],
    climbs: [],
    passes: [],
    milestones: [],
    cachedAt: 1000,
    ...overrides
  };
}

function createFakeIndexedDb(backingStore: Map<string, RouteDataPackage>) {
  const makeRequest = <T>(executor: () => T): IDBRequest<T> => {
    const req = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
      onerror: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null
    } as unknown as IDBRequest<T>;
    queueMicrotask(() => {
      try {
        (req as { result: T }).result = executor();
        req.onsuccess?.call(req, new Event('success'));
      } catch (err) {
        (req as { error: DOMException }).error = err as DOMException;
        req.onerror?.call(req, new Event('error'));
      }
    });
    return req;
  };

  const fakeStore = {
    getAllKeys: () => makeRequest(() => Array.from(backingStore.keys())),
    getKey: (key: string) => makeRequest(() => (backingStore.has(key) ? key : undefined)),
    get: (key: string) => makeRequest(() => (backingStore.has(key) ? structuredClone(backingStore.get(key)!) : undefined)),
    put: (val: RouteDataPackage) => makeRequest(() => { backingStore.set(val.routeId, structuredClone(val)); return val.routeId; }),
    delete: (key: string) => makeRequest(() => { backingStore.delete(key); return undefined; }),
    clear: () => makeRequest(() => { backingStore.clear(); return undefined; })
  };

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => fakeStore,
    transaction: () => ({ objectStore: () => fakeStore })
  };

  return {
    open: () => {
      const req = {
        result: fakeDb,
        onsuccess: null as ((ev: Event) => unknown) | null,
        onerror: null as ((ev: Event) => unknown) | null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => unknown) | null
      };
      queueMicrotask(() => req.onsuccess?.(new Event('success')));
      return req;
    }
  };
}

describe('OfflineRouteDbService', () => {
  const originalIndexedDB = globalThis.indexedDB;

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true
    });
  });

  it('does not retain full packages in inMemoryStore when IndexedDB succeeds', async () => {
    const backing = new Map<string, RouteDataPackage>();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakeIndexedDb(backing),
      configurable: true,
      writable: true
    });

    const service = new OfflineRouteDbService();
    const pkg = createPackage('route-a');
    await service.saveRoutePackage(pkg);

    const internalMemory = (service as unknown as { inMemoryStore: Map<string, RouteDataPackage> }).inMemoryStore;
    expect(internalMemory.size).toBe(0);
    expect(service.isRouteCachedSync('route-a')).toBe(true);

    const loaded = await service.getRoutePackage('route-a');
    expect(loaded?.routeId).toBe('route-a');
    expect(internalMemory.size).toBe(0);
  });

  it('serializes concurrent patchRoutePackage calls so no update is lost', async () => {
    const backing = new Map<string, RouteDataPackage>();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakeIndexedDb(backing),
      configurable: true,
      writable: true
    });

    const service = new OfflineRouteDbService();
    await service.saveRoutePackage(createPackage('route-race'));

    await Promise.all([
      service.patchRoutePackage('route-race', (pkg) => ({
        ...pkg,
        guidanceTrack: {
          total_km: 12,
          total_miles: 7.45,
          points: [[40, -105, 1600, 0, 0]]
        }
      })),
      service.patchRoutePackage('route-race', (pkg) => ({
        ...pkg,
        turns: [
          {
            mile: 1,
            km: 1.6,
            coordinates: [40.01, -105.01],
            direction: 'left',
            deflectionDeg: -90
          }
        ]
      })),
      service.patchRoutePackage('route-race', (pkg) => ({
        ...pkg,
        places: [
          {
            id: 'water-1',
            name: 'Spring',
            category: 'water',
            type: 'spring',
            is_in_town: false,
            location: { lat: 40.02, lon: -105.02 },
            distance_to_trail_km: 0,
            route_km: 2,
            route_mile: 1.24
          }
        ]
      }))
    ]);

    const finalPkg = await service.getRoutePackage('route-race');
    expect(finalPkg?.guidanceTrack?.total_km).toBe(12);
    expect(finalPkg?.turns?.length).toBe(1);
    expect(finalPkg?.places.length).toBe(1);
  });

  it('falls back to inMemoryStore when IndexedDB is unavailable', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const service = new OfflineRouteDbService();
    await service.saveRoutePackage(createPackage('route-mem'));
    expect(service.isRouteCachedSync('route-mem')).toBe(true);
    const loaded = await service.getRoutePackage('route-mem');
    expect(loaded?.routeId).toBe('route-mem');
  });
});
