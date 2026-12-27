import { Injectable } from '@angular/core';
import {
  ROLLING_TELEMETRY_RETENTION_MS,
  RollingTelemetryPoint
} from '../../data/models/telemetry.model';

/**
 * IndexedDB ring-buffer storage (`bikepack-rider-telemetry-24h-v1`) for 15-second
 * interval GPS points over the past 24 hours, with automatic in-memory fallback.
 */
@Injectable({
  providedIn: 'root'
})
export class RiderTelemetryDbService {
  readonly DB_NAME = 'bikepack-rider-telemetry-24h-v1';
  readonly STORE_NAME = 'points';

  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly memoryPoints = new Map<number, RollingTelemetryPoint>();
  private writeQueue: Promise<void> = Promise.resolve();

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
            db.createObjectStore(this.STORE_NAME, { keyPath: 'timestamp' });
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

  /** Appends one telemetry point and prunes points older than the 24h retention cutoff. */
  appendAndPrune(point: RollingTelemetryPoint, retentionCutoffMs: number): Promise<void> {
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        const db = await this.initDb();
        if (!db) {
          this.pruneMemory(retentionCutoffMs);
          this.memoryPoints.set(point.timestamp, { ...point });
          return;
        }

        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            const store = tx.objectStore(this.STORE_NAME);
            store.put({ ...point });
            if (typeof IDBKeyRange !== 'undefined') {
              store.delete(IDBKeyRange.upperBound(retentionCutoffMs, true));
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => {
              this.pruneMemory(retentionCutoffMs);
              this.memoryPoints.set(point.timestamp, { ...point });
              resolve();
            };
          } catch {
            this.pruneMemory(retentionCutoffMs);
            this.memoryPoints.set(point.timestamp, { ...point });
            resolve();
          }
        });
      });

    return this.writeQueue;
  }

  /** Loads all retained telemetry points from the past 24h sorted chronologically. */
  async getRecentPoints(
    nowMs = Date.now(),
    retentionMs = ROLLING_TELEMETRY_RETENTION_MS
  ): Promise<RollingTelemetryPoint[]> {
    const cutoffMs = nowMs - retentionMs;
    const db = await this.initDb();
    if (!db) {
      this.pruneMemory(cutoffMs);
      return Array.from(this.memoryPoints.values()).sort((a, b) => a.timestamp - b.timestamp);
    }

    return new Promise<RollingTelemetryPoint[]>((resolve) => {
      try {
        const tx = db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const range = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.lowerBound(cutoffMs) : undefined;
        const req = range ? store.getAll(range) : store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? (req.result as RollingTelemetryPoint[]) : [];
          resolve(
            rows
              .filter((r) => Number.isFinite(r.timestamp) && r.timestamp >= cutoffMs)
              .sort((a, b) => a.timestamp - b.timestamp)
          );
        };
        req.onerror = () => {
          this.pruneMemory(cutoffMs);
          resolve(Array.from(this.memoryPoints.values()).sort((a, b) => a.timestamp - b.timestamp));
        };
      } catch {
        this.pruneMemory(cutoffMs);
        resolve(Array.from(this.memoryPoints.values()).sort((a, b) => a.timestamp - b.timestamp));
      }
    });
  }

  /** Clears all retained rolling telemetry points. */
  async clearAll(): Promise<void> {
    this.memoryPoints.clear();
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

  private pruneMemory(cutoffMs: number): void {
    for (const ts of this.memoryPoints.keys()) {
      if (ts < cutoffMs) {
        this.memoryPoints.delete(ts);
      }
    }
  }
}
