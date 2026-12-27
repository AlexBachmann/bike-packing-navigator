import { Injectable, computed, inject, signal } from '@angular/core';
import {
  ROLLING_TELEMETRY_RETENTION_MS,
  ROLLING_TELEMETRY_SAMPLE_INTERVAL_MS,
  RollingTelemetryPoint
} from '../../data/models/telemetry.model';
import { RiderTelemetryDbService } from '../../system/storage/rider-telemetry-db.service';
import { TerrainProfileService } from '../physics/terrain-profile.service';

const MIN_SAMPLE_SPACING_MS = ROLLING_TELEMETRY_SAMPLE_INTERVAL_MS - 500; // 14.5s guard against 1s timer jitter

/**
 * Maintains the rider's 24-hour 15-second interval GPS history in memory and IndexedDB.
 */
@Injectable({
  providedIn: 'root'
})
export class RiderTelemetryService {
  private readonly db = inject(RiderTelemetryDbService);
  private readonly terrain = inject(TerrainProfileService, { optional: true });

  readonly points = signal<RollingTelemetryPoint[]>([]);
  readonly isLoaded = signal<boolean>(false);

  readonly pointCount = computed(() => this.points().length);
  readonly oldestTimestamp = computed(() => {
    const pts = this.points();
    return pts.length > 0 ? pts[0].timestamp : null;
  });
  readonly newestTimestamp = computed(() => {
    const pts = this.points();
    return pts.length > 0 ? pts[pts.length - 1].timestamp : null;
  });

  private initPromise: Promise<void> | null = null;
  private lastRecordedTs = 0;

  /** Loads the 24-hour rolling telemetry buffer from IndexedDB once (idempotent). */
  init(nowMs = Date.now()): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.db
      .getRecentPoints(nowMs, ROLLING_TELEMETRY_RETENTION_MS)
      .then((loaded) => {
        // Merge in any samples captured before init() finished
        const existing = this.points();
        const cutoff = nowMs - ROLLING_TELEMETRY_RETENTION_MS;
        const byTs = new Map<number, RollingTelemetryPoint>();
        for (const p of loaded) {
          if (p.timestamp >= cutoff) byTs.set(p.timestamp, p);
        }
        for (const p of existing) {
          if (p.timestamp >= cutoff) byTs.set(p.timestamp, p);
        }
        const merged = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
        this.points.set(merged);
        if (merged.length > 0) {
          this.lastRecordedTs = merged[merged.length - 1].timestamp;
        }
        this.isLoaded.set(true);
      })
      .catch(() => {
        this.isLoaded.set(true);
      });

    return this.initPromise;
  }

  /**
   * Records a live GPS fix at most once per ~15 seconds and prunes entries older than 24 hours.
   * Returns true if the sample was stored, false if throttled or invalid.
   */
  async recordFix(input: {
    lat: number;
    lon: number;
    gpsEleM?: number | null;
    accuracyM?: number | null;
    speedKph?: number | null;
    headingDeg?: number | null;
    routeId?: string | null;
    routeKm?: number | null;
    offRoute?: boolean;
    timestamp?: number;
  }): Promise<boolean> {
    if (!Number.isFinite(input.lat) || !Number.isFinite(input.lon)) {
      return false;
    }

    const ts =
      typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
        ? Math.round(input.timestamp)
        : Date.now();

    if (this.lastRecordedTs > 0 && ts - this.lastRecordedTs < MIN_SAMPLE_SPACING_MS) {
      return false;
    }

    const offRoute = Boolean(input.offRoute);
    const routeKm =
      !offRoute && typeof input.routeKm === 'number' && Number.isFinite(input.routeKm)
        ? Math.round(input.routeKm * 10_000) / 10_000
        : null;

    let routeEleM: number | null = null;
    if (routeKm !== null && this.terrain && this.terrain.trackPoints().length > 0) {
      const ele = this.terrain.getSmoothedElevationAtKm(routeKm);
      if (Number.isFinite(ele)) {
        routeEleM = Math.round(ele * 10) / 10;
      }
    }

    const pt: RollingTelemetryPoint = {
      timestamp: ts,
      lat: input.lat,
      lon: input.lon,
      gpsEleM:
        typeof input.gpsEleM === 'number' && Number.isFinite(input.gpsEleM)
          ? Math.round(input.gpsEleM * 10) / 10
          : null,
      accuracyM:
        typeof input.accuracyM === 'number' && Number.isFinite(input.accuracyM)
          ? Math.round(input.accuracyM * 10) / 10
          : null,
      speedKph:
        typeof input.speedKph === 'number' && Number.isFinite(input.speedKph)
          ? Math.round(input.speedKph * 10) / 10
          : null,
      headingDeg:
        typeof input.headingDeg === 'number' && Number.isFinite(input.headingDeg)
          ? Math.round(input.headingDeg * 10) / 10
          : null,
      routeId: input.routeId ?? null,
      routeKm,
      routeEleM,
      offRoute
    };

    const cutoff = ts - ROLLING_TELEMETRY_RETENTION_MS;
    this.lastRecordedTs = ts;
    this.points.update((prev) => {
      const kept = prev.filter((p) => p.timestamp >= cutoff && p.timestamp !== ts);
      kept.push(pt);
      if (kept.length >= 2 && kept[kept.length - 2].timestamp > ts) {
        kept.sort((a, b) => a.timestamp - b.timestamp);
      }
      return kept;
    });

    await this.db.appendAndPrune(pt, cutoff);
    return true;
  }

  /** Clears all 24h rolling telemetry from memory and IndexedDB. */
  async clear(): Promise<void> {
    this.lastRecordedTs = 0;
    this.points.set([]);
    await this.db.clearAll();
  }
}
