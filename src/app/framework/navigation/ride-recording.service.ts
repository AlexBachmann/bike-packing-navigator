import { Injectable, computed, inject, signal } from '@angular/core';
import { haversineMeters } from '../../data/math/geo-math';
import { serializeRouteToGpx } from '../../data/math/gpx-io';
import { KM_PER_MILE } from '../../data/math/units';
import { BreadcrumbPoint } from '../../data/models/ride-cockpit.model';
import { RideRecordingDbService } from '../../system/storage/ride-recording-db.service';

@Injectable({
  providedIn: 'root',
})
export class RideRecordingService {
  private readonly db = inject(RideRecordingDbService);

  readonly isRecording = signal<boolean>(false);
  readonly activeRouteId = signal<string | null>(null);
  readonly points = signal<BreadcrumbPoint[]>([]);

  readonly recordedDistanceKm = computed<number>(() => {
    const pts = this.points();
    if (pts.length < 2) return 0;
    let totalMeters = 0;
    for (let i = 1; i < pts.length; i++) {
      totalMeters += haversineMeters(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
    }
    return Math.round((totalMeters / 1000) * 100) / 100;
  });

  readonly recordedElevationGainM = computed<number>(() => {
    const pts = this.points();
    if (pts.length < 2) return 0;
    let gain = 0;
    for (let i = 1; i < pts.length; i++) {
      const prevEle = pts[i - 1].ele;
      const currEle = pts[i].ele;
      if (
        typeof prevEle === 'number' &&
        typeof currEle === 'number' &&
        Number.isFinite(prevEle) &&
        Number.isFinite(currEle) &&
        currEle > prevEle
      ) {
        gain += currEle - prevEle;
      }
    }
    return Math.round(gain);
  });

  start(routeId: string): void {
    this.activeRouteId.set(routeId);
    this.isRecording.set(true);
  }

  pause(): void {
    this.isRecording.set(false);
  }

  async loadRoute(routeId: string): Promise<BreadcrumbPoint[]> {
    const loaded = await this.db.getPoints(routeId);
    this.activeRouteId.set(routeId);
    this.points.set(loaded);
    return loaded;
  }

  async recordPoint(
    routeId: string,
    lat: number,
    lon: number,
    ele = 0,
    timestamp = Date.now(),
  ): Promise<void> {
    if (!routeId || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      return;
    }

    const pt: BreadcrumbPoint = {
      lat,
      lon,
      ele: Number.isFinite(ele) ? ele : 0,
      timestamp: Number.isFinite(timestamp) ? timestamp : Date.now(),
    };

    if (this.activeRouteId() === routeId) {
      this.points.update((list) => [...list, pt]);
    }
    await this.db.appendPoint(routeId, pt);
  }

  async clear(routeId: string): Promise<void> {
    if (this.activeRouteId() === routeId) {
      this.points.set([]);
    }
    await this.db.clearRoute(routeId);
  }

  exportGpx(routeName: string): string {
    const pts = this.points();
    let cumKm = 0;
    const tuples: [number, number, number, number, number][] = pts.map((p, i) => {
      if (i > 0) {
        cumKm += haversineMeters(pts[i - 1].lat, pts[i - 1].lon, p.lat, p.lon) / 1000;
      }
      return [p.lat, p.lon, p.ele ?? 0, cumKm, cumKm / KM_PER_MILE];
    });
    return serializeRouteToGpx(routeName || 'Recorded Ride', tuples);
  }
}
