import { Injectable } from '@angular/core';
import { RouteDataPackage } from '../../data/models/route.model';

export interface IOfflineStorageService {
  readonly DB_NAME: string;
  readonly STORE_NAME: string;
  isRouteCached(routeId: string): Promise<boolean>;
  getRoutePackage(routeId: string): Promise<RouteDataPackage | null>;
  saveRoutePackage(pkg: RouteDataPackage): Promise<void>;
  patchRoutePackage(
    routeId: string,
    updater: (pkg: RouteDataPackage) => RouteDataPackage
  ): Promise<void>;
  getCachedRouteIds(): Promise<string[]>;
  removeRoutePackage(routeId: string): Promise<void>;
  clearAll(): Promise<void>;
}

/**
 * IndexedDB storage for offline RouteDataPackage objects.
 *
 * Memory safety: when IndexedDB is available, full packages are NOT duplicated or retained
 * in `inMemoryStore` (only lightweight `routeId` keys are cached in `cachedRouteIds`).
 * `inMemoryStore` is used strictly as a fallback when IndexedDB is unavailable or fails.
 *
 * Concurrency safety: `patchRoutePackage` serializes updates per route via a promise chain
 * so concurrent patches (e.g. guidanceTrack, water_access, turns) never overwrite each other.
 */
@Injectable({
  providedIn: 'root'
})
export class OfflineRouteDbService implements IOfflineStorageService {
  readonly DB_NAME = 'bikepack-offline-v1';
  readonly STORE_NAME = 'route-packages';

  private readonly cachedRouteIds = new Set<string>();
  private readonly inMemoryStore = new Map<string, RouteDataPackage>();
  private readonly patchQueues = new Map<string, Promise<void>>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  constructor() {
    this.initDb();
  }

  private initDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(this.DB_NAME, 1);

        req.onupgradeneeded = (event: IDBVersionChangeEvent) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(this.STORE_NAME)) {
            db.createObjectStore(this.STORE_NAME, { keyPath: 'routeId' });
          }
        };

        req.onsuccess = () => {
          const db = req.result;
          try {
            const tx = db.transaction(this.STORE_NAME, 'readonly');
            const store = tx.objectStore(this.STORE_NAME);
            const getAllKeysReq = store.getAllKeys();
            getAllKeysReq.onsuccess = () => {
              const keys = getAllKeysReq.result as string[];
              for (const key of keys) {
                this.cachedRouteIds.add(String(key));
              }
            };
          } catch {
            // Ignore transaction error on initial sync
          }
          resolve(db);
        };

        req.onerror = () => {
          console.warn('IndexedDB unavailable, using in-memory store');
          resolve(null);
        };
      } catch (err) {
        console.warn('Error opening IndexedDB:', err);
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  isRouteCachedSync(routeId: string): boolean {
    return this.cachedRouteIds.has(routeId) || this.inMemoryStore.has(routeId);
  }

  async isRouteCached(routeId: string): Promise<boolean> {
    if (this.cachedRouteIds.has(routeId) || this.inMemoryStore.has(routeId)) {
      return true;
    }

    const db = await this.initDb();
    if (!db) {
      return this.inMemoryStore.has(routeId);
    }

    return new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.getKey(routeId);
        req.onsuccess = () => {
          const exists = req.result !== undefined && req.result !== null;
          if (exists) {
            this.cachedRouteIds.add(routeId);
          }
          resolve(exists);
        };
        req.onerror = () => resolve(false);
      } catch {
        resolve(this.inMemoryStore.has(routeId));
      }
    });
  }

  async getRoutePackage(routeId: string): Promise<RouteDataPackage | null> {
    const db = await this.initDb();
    if (!db) {
      const memoryPkg = this.inMemoryStore.get(routeId);
      return memoryPkg ? structuredClone(memoryPkg) : null;
    }

    return new Promise<RouteDataPackage | null>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.get(routeId);
        req.onsuccess = () => {
          if (req.result) {
            this.cachedRouteIds.add(routeId);
            resolve(req.result as RouteDataPackage);
          } else {
            const memoryPkg = this.inMemoryStore.get(routeId);
            resolve(memoryPkg ? structuredClone(memoryPkg) : null);
          }
        };
        req.onerror = () => {
          const memoryPkg = this.inMemoryStore.get(routeId);
          resolve(memoryPkg ? structuredClone(memoryPkg) : null);
        };
      } catch {
        const memoryPkg = this.inMemoryStore.get(routeId);
        resolve(memoryPkg ? structuredClone(memoryPkg) : null);
      }
    });
  }

  async saveRoutePackage(pkg: RouteDataPackage): Promise<void> {
    const db = await this.initDb();
    if (!db) {
      this.cachedRouteIds.add(pkg.routeId);
      this.inMemoryStore.set(pkg.routeId, structuredClone(pkg));
      return;
    }

    return new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.put(pkg);
        req.onsuccess = () => {
          this.cachedRouteIds.add(pkg.routeId);
          this.inMemoryStore.delete(pkg.routeId);
          resolve();
        };
        req.onerror = (err) => {
          reject(err);
        };
      } catch {
        // IndexedDB transaction failed synchronously: fall back to in-memory store
        this.cachedRouteIds.add(pkg.routeId);
        this.inMemoryStore.set(pkg.routeId, structuredClone(pkg));
        resolve();
      }
    });
  }

  /**
   * Atomically reads, transforms, and persists a route package, serialized per `routeId`
   * so concurrent callers cannot clobber each other's patches.
   */
  patchRoutePackage(
    routeId: string,
    updater: (pkg: RouteDataPackage) => RouteDataPackage
  ): Promise<void> {
    const previous = this.patchQueues.get(routeId) ?? Promise.resolve();
    const next = previous
      .catch(() => {
        // Ensure a prior failed patch does not permanently stall subsequent updates.
      })
      .then(async () => {
        const existing = await this.getRoutePackage(routeId);
        if (!existing) return;
        const updated = updater(existing);
        await this.saveRoutePackage(updated);
      });

    this.patchQueues.set(routeId, next);
    const cleanup = () => {
      if (this.patchQueues.get(routeId) === next) {
        this.patchQueues.delete(routeId);
      }
    };
    next.then(cleanup, cleanup);
    return next;
  }

  async getCachedRouteIds(): Promise<string[]> {
    const db = await this.initDb();
    if (!db) {
      return Array.from(this.inMemoryStore.keys());
    }

    return new Promise<string[]>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.getAllKeys();
        req.onsuccess = () => {
          const keys = (req.result as string[]).map(String);
          for (const k of keys) {
            this.cachedRouteIds.add(k);
          }
          for (const k of this.inMemoryStore.keys()) {
            if (!keys.includes(k)) {
              keys.push(k);
            }
          }
          resolve(keys);
        };
        req.onerror = () => resolve(Array.from(this.inMemoryStore.keys()));
      } catch {
        resolve(Array.from(this.inMemoryStore.keys()));
      }
    });
  }

  async removeRoutePackage(routeId: string): Promise<void> {
    this.cachedRouteIds.delete(routeId);
    this.inMemoryStore.delete(routeId);

    const db = await this.initDb();
    if (!db) return;

    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.delete(routeId);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async clearAll(): Promise<void> {
    this.cachedRouteIds.clear();
    this.inMemoryStore.clear();

    const db = await this.initDb();
    if (!db) return;

    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
