import { Injectable, signal, computed } from '@angular/core';
import { SurfaceInterval } from '../../data/models/physics.model';
import {
  SURFACE_CRR_MAP,
  TRACKTYPE_MULTIPLIERS,
  WET_MUD_CRR_MULTIPLIER,
  DEFAULT_SURFACE_CRR,
  DEFAULT_TRACKTYPE_MULTIPLIER,
  SINGLETRACK_CRR_PENALTY
} from '../../data/math/physics-constants';

export type TrackPointTuple = [number, number, number, number, number];

const SMOOTHING_HALF_WINDOW_KM = 0.25; // 500 m centered moving average

const MUD_SUSCEPTIBLE_SURFACES = new Set([
  'dirt',
  'ground',
  'earth',
  'clay',
  'mud',
  'grass',
  'unpaved'
]);

export function isMudSusceptibleSurface(surface: string): boolean {
  return MUD_SUSCEPTIBLE_SURFACES.has((surface || '').toLowerCase());
}

@Injectable({
  providedIn: 'root'
})
export class TerrainProfileService {
  readonly surfaceIntervals = signal<SurfaceInterval[]>([]);
  readonly trackPoints = signal<TrackPointTuple[]>([]);
  private smoothedElevations: number[] = [];

  readonly totalDistanceKm = computed(() => {
    const pts = this.trackPoints();
    if (pts.length > 0) {
      return Math.ceil(pts[pts.length - 1][3]);
    }
    return 0;
  });

  setSurfaceIntervals(intervals: SurfaceInterval[]): void {
    this.surfaceIntervals.set(intervals);
  }

  setTrackPoints(points: TrackPointTuple[]): void {
    this.trackPoints.set(points);
    this.smoothedElevations = this.computeSmoothedElevations(points);
  }

  private computeSmoothedElevations(points: TrackPointTuple[]): number[] {
    const n = points.length;
    if (n === 0) return [];
    if (n === 1) return [points[0][2]];

    const smoothed = new Array<number>(n);
    let left = 0;
    let right = -1;
    let sum = 0;

    for (let i = 0; i < n; i++) {
      const centerKm = points[i][3];
      const minKm = centerKm - SMOOTHING_HALF_WINDOW_KM;
      const maxKm = centerKm + SMOOTHING_HALF_WINDOW_KM;

      while (right + 1 < n && points[right + 1][3] <= maxKm) {
        right++;
        sum += points[right][2];
      }
      while (left <= right && points[left][3] < minKm) {
        sum -= points[left][2];
        left++;
      }

      const count = right - left + 1;
      smoothed[i] = count > 0 ? sum / count : points[i][2];
    }

    return smoothed;
  }

  getCrr(surface: string, tracktype: string, roadClass: string): number {
    const s = (surface || '').toLowerCase();
    const baseCrr = Object.prototype.hasOwnProperty.call(SURFACE_CRR_MAP, s)
      ? SURFACE_CRR_MAP[s]
      : DEFAULT_SURFACE_CRR;

    const tt = (tracktype || '').toLowerCase();
    const ttMult = Object.prototype.hasOwnProperty.call(TRACKTYPE_MULTIPLIERS, tt)
      ? TRACKTYPE_MULTIPLIERS[tt]
      : DEFAULT_TRACKTYPE_MULTIPLIER;

    let crr = baseCrr * ttMult;

    const hw = (roadClass || '').toLowerCase();
    if (hw === 'path' || hw === 'footway' || hw === 'bridleway') {
      crr += SINGLETRACK_CRR_PENALTY;
    }

    return Math.round(crr * 10000) / 10000;
  }

  /**
   * Computes rolling resistance adjusted for wet/muddy trail conditions.
   * Applies `WET_MUD_CRR_MULTIPLIER` when the surface is mud-susceptible and
   * either rainfall >= 0.8 mm/h or soil moisture >= 0.35.
   */
  getWetAdjustedCrr(
    surface: string,
    tracktype: string,
    roadClass: string,
    rainMmH: number = 0,
    soilMoisture: number = 0
  ): number {
    const base = this.getCrr(surface, tracktype, roadClass);
    const isWet =
      (Number.isFinite(rainMmH) && rainMmH >= 0.8) ||
      (Number.isFinite(soilMoisture) && soilMoisture >= 0.35);

    if (isWet && isMudSusceptibleSurface(surface)) {
      return Math.round(base * WET_MUD_CRR_MULTIPLIER * 10000) / 10000;
    }
    return base;
  }

  calculateGrade(startEleM: number, endEleM: number, lengthMeters: number): number {
    return lengthMeters > 0 ? (endEleM - startEleM) / lengthMeters : 0;
  }

  /**
   * Finds road classification, surface, and tracktype at a specific km along the route.
   * When `km` falls in a gap between intervals, chooses the nearer neighboring interval.
   */
  getSurfaceAtKm(
    km: number,
    customIntervals?: SurfaceInterval[]
  ): { roadClass: string; surface: string; tracktype: string } {
    const intervals = customIntervals ?? this.surfaceIntervals();
    if (!intervals.length) {
      return { roadClass: 'unclassified', surface: 'gravel', tracktype: 'grade2' };
    }

    let low = 0;
    let high = intervals.length - 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const [start, end, hw, surf, tt] = intervals[mid];
      if (km >= start && km <= end) {
        return { roadClass: hw, surface: surf, tracktype: tt };
      }
      if (km < start) {
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    // Gap fallback: pick the closer of intervals[high] (left) and intervals[low] (right)
    const leftIdx = Math.max(0, Math.min(intervals.length - 1, high));
    const rightIdx = Math.max(0, Math.min(intervals.length - 1, low));
    const distLeft = Math.abs(km - intervals[leftIdx][1]);
    const distRight = Math.abs(intervals[rightIdx][0] - km);
    const chosen = distLeft <= distRight ? intervals[leftIdx] : intervals[rightIdx];

    return {
      roadClass: chosen[2],
      surface: chosen[3],
      tracktype: chosen[4]
    };
  }

  /**
   * Linearly interpolates elevation in meters at a given kilometer from trackPoints.
   * Returns 0 when no track points are loaded (never a hardcoded fake elevation).
   */
  getElevationAtKm(km: number, customPts?: TrackPointTuple[]): number {
    const pts = customPts ?? this.trackPoints();
    if (!pts.length) return 0;

    let low = 0;
    let high = pts.length - 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const ptKm = pts[mid][3];
      if (Math.abs(ptKm - km) < 0.001) {
        return pts[mid][2];
      }
      if (ptKm < km) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const idx = Math.max(0, Math.min(pts.length - 2, high));
    const p1 = pts[idx];
    const p2 = pts[idx + 1];
    const dKm = p2[3] - p1[3];
    if (dKm <= 0.0001) return p1[2];

    const ratio = Math.max(0, Math.min(1, (km - p1[3]) / dKm));
    return p1[2] + ratio * (p2[2] - p1[2]);
  }

  /**
   * Returns the 500 m smoothed elevation at `km` using the precomputed moving average.
   * Falls back to raw interpolated elevation for custom or short tracks.
   */
  getSmoothedElevationAtKm(km: number, customPts?: TrackPointTuple[]): number {
    const pts = customPts ?? this.trackPoints();
    if (!pts.length) return 0;

    const useSmoothed = !customPts && this.smoothedElevations.length === pts.length;
    if (!useSmoothed || pts.length < 2) {
      return this.getElevationAtKm(km, customPts);
    }

    let low = 0;
    let high = pts.length - 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const ptKm = pts[mid][3];
      if (Math.abs(ptKm - km) < 0.001) {
        return this.smoothedElevations[mid];
      }
      if (ptKm < km) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const idx = Math.max(0, Math.min(pts.length - 2, high));
    const dKm = pts[idx + 1][3] - pts[idx][3];
    if (dKm <= 0.0001) return this.smoothedElevations[idx];

    const ratio = Math.max(0, Math.min(1, (km - pts[idx][3]) / dKm));
    return this.smoothedElevations[idx] + ratio * (this.smoothedElevations[idx + 1] - this.smoothedElevations[idx]);
  }

  getElevationWithCursor(
    pts: TrackPointTuple[],
    km: number,
    startIdx: number
  ): { ele: number; nextIdx: number } {
    if (!pts.length) return { ele: 0, nextIdx: 0 };

    let idx = Math.max(0, Math.min(pts.length - 1, startIdx));
    while (idx > 0 && pts[idx][3] > km) {
      idx--;
    }
    while (idx < pts.length - 1 && pts[idx + 1][3] <= km) {
      idx++;
    }

    if (idx >= pts.length - 1) {
      return { ele: pts[pts.length - 1][2], nextIdx: idx };
    }

    const p1 = pts[idx];
    const p2 = pts[idx + 1];
    const dKm = p2[3] - p1[3];
    if (dKm <= 0.0001) return { ele: p1[2], nextIdx: idx };

    const ratio = Math.max(0, Math.min(1, (km - p1[3]) / dKm));
    const ele = p1[2] + ratio * (p2[2] - p1[2]);
    return { ele, nextIdx: idx };
  }

  getSmoothedElevationWithCursor(
    pts: TrackPointTuple[],
    km: number,
    startIdx: number
  ): { ele: number; nextIdx: number } {
    if (!pts.length) return { ele: 0, nextIdx: 0 };
    const useSmoothed = pts === this.trackPoints() && this.smoothedElevations.length === pts.length;
    if (!useSmoothed || pts.length < 2) {
      return this.getElevationWithCursor(pts, km, startIdx);
    }

    let idx = Math.max(0, Math.min(pts.length - 1, startIdx));
    while (idx > 0 && pts[idx][3] > km) {
      idx--;
    }
    while (idx < pts.length - 1 && pts[idx + 1][3] <= km) {
      idx++;
    }

    if (idx >= pts.length - 1) {
      return { ele: this.smoothedElevations[pts.length - 1], nextIdx: idx };
    }

    const dKm = pts[idx + 1][3] - pts[idx][3];
    if (dKm <= 0.0001) return { ele: this.smoothedElevations[idx], nextIdx: idx };

    const ratio = Math.max(0, Math.min(1, (km - pts[idx][3]) / dKm));
    const e1 = this.smoothedElevations[idx];
    const e2 = this.smoothedElevations[idx + 1];
    return { ele: e1 + ratio * (e2 - e1), nextIdx: idx };
  }

  getSurfaceWithCursor(
    intervals: SurfaceInterval[],
    km: number,
    startIdx: number
  ): { roadClass: string; surface: string; tracktype: string; nextIdx: number } {
    if (!intervals.length) {
      return { roadClass: 'unclassified', surface: 'gravel', tracktype: 'grade2', nextIdx: 0 };
    }

    let idx = Math.max(0, Math.min(intervals.length - 1, startIdx));
    while (idx > 0 && km < intervals[idx][0]) {
      idx--;
    }
    while (idx < intervals.length - 1 && km > intervals[idx][1]) {
      idx++;
    }

    const cur = intervals[idx];
    return {
      roadClass: cur[2],
      surface: cur[3],
      tracktype: cur[4],
      nextIdx: idx
    };
  }
}
