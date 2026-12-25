import { TestBed } from '@angular/core/testing';
import { PmtilesStorageService, CompositePMTiles } from './pmtiles-storage.service';
import { PmtilesDbService } from './pmtiles-db.service';
import { PmtilesDownloaderService } from './pmtiles-downloader.service';
import { StoredPmtilesRecord } from '../../data/models/pmtiles.model';

function createFakePmtilesIdb(backing: Map<string, StoredPmtilesRecord>) {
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

  const makeCursorRequest = () => {
    const entries = Array.from(backing.values());
    let idx = 0;
    const req = {
      result: null as unknown,
      onsuccess: null as ((ev: Event) => unknown) | null,
      onerror: null as ((ev: Event) => unknown) | null
    };
    const advance = () => {
      queueMicrotask(() => {
        if (idx < entries.length) {
          req.result = {
            value: entries[idx++],
            continue: advance
          };
        } else {
          req.result = null;
        }
        req.onsuccess?.(new Event('success'));
      });
    };
    advance();
    return req;
  };

  const fakeStore = {
    getAllKeys: () => makeRequest(() => Array.from(backing.keys())),
    getAll: () => makeRequest(() => Array.from(backing.values())),
    getKey: (key: string) => makeRequest(() => (backing.has(key) ? key : undefined)),
    get: (key: string) => makeRequest(() => backing.get(key)),
    put: (val: StoredPmtilesRecord) => makeRequest(() => { backing.set(val.key, val); return val.key; }),
    delete: (key: string) => makeRequest(() => { backing.delete(key); return undefined; }),
    clear: () => makeRequest(() => { backing.clear(); return undefined; }),
    openCursor: () => makeCursorRequest(),
    index: () => ({
      getKey: (routeId: string) =>
        makeRequest(() => Array.from(backing.values()).find((v) => v.routeId === routeId)?.key)
    })
  };

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({ ...fakeStore, createIndex: () => {} }),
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

describe('PmtilesStorageService & helpers', () => {
  const originalIndexedDB = globalThis.indexedDB;

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true
    });
    vi.restoreAllMocks();
  });

  it('cleans up protocol.tiles on deleteArchive (including alias and empty composite) and clearAllArchives', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(PmtilesStorageService);
    await service.ready;

    const blob = new Blob(['test-pmtiles-data']);
    service.registerArchive('tour-divide-2025', blob, '1');
    service.registerArchive('tour-divide-2025', blob, '2');

    const protocol = service.getProtocol();
    expect(protocol.tiles.has('tour-divide-2025/1')).toBe(true);
    expect(protocol.tiles.has('tour-divide-2025/section-1')).toBe(true);
    expect(protocol.tiles.has('tour-divide-2025')).toBe(true);

    await service.deleteArchive('tour-divide-2025', '1');
    expect(protocol.tiles.has('tour-divide-2025/1')).toBe(false);
    expect(protocol.tiles.has('tour-divide-2025/section-1')).toBe(false);
    // Section 2 still exists, so composite remains
    expect(protocol.tiles.has('tour-divide-2025')).toBe(true);

    await service.deleteArchive('tour-divide-2025', '2');
    expect(protocol.tiles.has('tour-divide-2025/2')).toBe(false);
    expect(protocol.tiles.has('tour-divide-2025/section-2')).toBe(false);
    // Composite is now empty and removed from protocol.tiles
    expect(protocol.tiles.has('tour-divide-2025')).toBe(false);

    service.registerArchive('colorado-trail', blob);
    expect(protocol.tiles.has('colorado-trail')).toBe(true);

    await service.clearAllArchives();
    expect(protocol.tiles.size).toBe(0);
  });

  it('awaits cachedKeys population in initDb() and avoids retaining Blobs in memoryArchives', async () => {
    const backing = new Map<string, StoredPmtilesRecord>([
      [
        'colorado-trail',
        {
          key: 'colorado-trail',
          routeId: 'colorado-trail',
          blob: new Blob(['12345']),
          sizeBytes: 5,
          updatedAt: Date.now()
        }
      ]
    ]);
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createFakePmtilesIdb(backing),
      configurable: true,
      writable: true
    });

    const db = new PmtilesDbService();
    await db.initDb();
    expect(db.isRouteCachedSync('colorado-trail')).toBe(true);

    const bytes = await db.getTotalStorageBytes();
    expect(bytes).toBe(5);
    expect(db.memoryArchives.size).toBe(0);

    const fetched = await db.getArchive('colorado-trail');
    expect(fetched?.size).toBe(5);
    expect(db.memoryArchives.size).toBe(0);
  });

  it('rethrows AbortError immediately in CompositePMTiles.getZxy()', async () => {
    const controller = new AbortController();
    const sec1 = {
      getZxy: vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    };
    const sec2 = {
      getZxy: vi.fn().mockResolvedValue({ data: new ArrayBuffer(8) })
    };
    const composite = new CompositePMTiles('route', [
      { id: '1', pmtiles: sec1 as any },
      { id: '2', pmtiles: sec2 as any }
    ]);

    await expect(composite.getZxy(5, 1, 2, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(sec2.getZxy).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent in-flight downloadArchive calls for the same route key', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      body: null,
      blob: async () => new Blob(['abc'])
    } as unknown as Response);

    TestBed.configureTestingModule({});
    const downloader = TestBed.inject(PmtilesDownloaderService);
    downloader.setArchiveSaver(async () => {});

    const [b1, b2] = await Promise.all([
      downloader.downloadArchive('ct', '/data/routes/ct/corridor.pmtiles'),
      downloader.downloadArchive('ct', '/data/routes/ct/corridor.pmtiles')
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(b1).toBe(b2);
  });
});
