import { Injectable } from '@angular/core';
import { BreadcrumbPoint } from '../../data/models/ride-cockpit.model';

interface StoredRideTrack {
  routeId: string;
  points: BreadcrumbPoint[];
  updatedAt: number;
}

/**
 * IndexedDB storage (`bikepack-ride-tracks-v1`) for live GPS breadcrumb recordings
 * with automatic in-memory fallback when IndexedDB is unavailable.
 */
@Injectable({
  providedIn: 'root'
})
export class RideRecordingDbService {
  readonly DB_NAME = 'bikepack-ride-tracks-v1';
  readonly STORE_NAME = 'tracks';

  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly memoryTracks = new Map<string, BreadcrumbPoint[]>();
  private readonly writeQueues = new Map<string, Promise<void>>();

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

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  appendPoint(routeId: string, point: BreadcrumbPoint): Promise<void> {
    if (!routeId) return Promise.resolve();
    const prev = this.writeQueues.get(routeId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        const existing = await this.getPoints(routeId);
        const updated = [...existing, { ...point }];
        await this.savePoints(routeId, updated);
      });

    this.writeQueues.set(routeId, next);
    const cleanup = () => {
      if (this.writeQueues.get(routeId) === next) {
        this.writeQueues.delete(routeId);
      }
    };
    next.then(cleanup, cleanup);
    return next;
  }

  async getPoints(routeId: string): Promise<BreadcrumbPoint[]> {
    if (!routeId) return [];
    const db = await this.initDb();
    if (!db) {
      return [...(this.memoryTracks.get(routeId) ?? [])];
    }

    return new Promise<BreadcrumbPoint[]>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const req = store.get(routeId);
        req.onsuccess = () => {
          const record = req.result as StoredRideTrack | undefined;
          resolve(record && Array.isArray(record.points) ? [...record.points] : []);
        };
        req.onerror = () => resolve([...(this.memoryTracks.get(routeId) ?? [])]);
      } catch {
        resolve([...(this.memoryTracks.get(routeId) ?? [])]);
      }
    });
  }

  async clearRoute(routeId: string): Promise<void> {
    if (!routeId) return;
    this.memoryTracks.delete(routeId);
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

  private async savePoints(routeId: string, points: BreadcrumbPoint[]): Promise<void> {
    const db = await this.initDb();
    if (!db) {
      this.memoryTracks.set(routeId, points);
      return;
    }

    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        const record: StoredRideTrack = {
          routeId,
          points,
          updatedAt: Date.now()
        };
        const req = store.put(record);
        req.onsuccess = () => {
          this.memoryTracks.delete(routeId);
          resolve();
        };
        req.onerror = () => {
          this.memoryTracks.set(routeId, points);
          resolve();
        };
      } catch {
        this.memoryTracks.set(routeId, points);
        resolve();
      }
    });
  }
}
