import { Injectable, inject } from '@angular/core';
import { ProjectionResult } from '../../data/models/waypoint.model';
import { DEG_TO_RAD, EARTH_RADIUS_KM } from '../../data/math/geo-math';
import { MILES_PER_KM } from '../../data/math/units';
import { RouteLoaderService } from './route-loader.service';

@Injectable({
  providedIn: 'root'
})
export class RouteProjectionService {
  private readonly loader = inject(RouteLoaderService);

  projectOntoRoute(lat: number, lon: number): ProjectionResult | null {
    const guidance = typeof this.loader.guidanceTrackPoints === 'function'
      ? this.loader.guidanceTrackPoints()
      : [];
    const points = guidance && guidance.length >= 2 ? guidance : this.loader.trackPoints();
    return this.projectOntoPoints(lat, lon, points);
  }

  projectOntoPoints(
    lat: number,
    lon: number,
    points: [number, number, number, number, number, ...number[]][]
  ): ProjectionResult | null {
    if (!points || points.length < 2) return null;

    const cosLat = Math.cos(lat * DEG_TO_RAD);
    const is7D = points[0].length >= 7;

    let bestDist = Infinity;
    let bestKm = 0;
    let bestMile = 0;
    let bestPoint = { lat: points[0][0], lon: points[0][1], ele: points[0][2] };

    const evaluateSegment = (p1: readonly number[], p2: readonly number[]) => {
      const x1 = (p1[1] - lon) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat;
      const y1 = (p1[0] - lat) * DEG_TO_RAD * EARTH_RADIUS_KM;
      const x2 = (p2[1] - lon) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat;
      const y2 = (p2[0] - lat) * DEG_TO_RAD * EARTH_RADIUS_KM;

      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;

      let t = 0;
      if (lenSq > 1e-9) {
        t = Math.max(0, Math.min(1, (-x1 * dx - y1 * dy) / lenSq));
      }

      const qx = x1 + t * dx;
      const qy = y1 + t * dy;
      const d = Math.sqrt(qx * qx + qy * qy);

      if (d < bestDist) {
        bestDist = d;
        if (is7D) {
          bestKm = p1[5] + t * (p2[5] - p1[5]);
          bestMile = p1[6] + t * (p2[6] - p1[6]);
        } else {
          bestKm = p1[3] + t * (p2[3] - p1[3]);
          bestMile = p1[4] + t * (p2[4] - p1[4]);
        }
        bestPoint = {
          lat: p1[0] + t * (p2[0] - p1[0]),
          lon: p1[1] + t * (p2[1] - p1[1]),
          ele: p1[2] + t * (p2[2] - p1[2])
        };
      }
    };

    let candidateChecked = false;
    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i];
      const p2 = points[i + 1];
      if (Math.abs(p1[0] - lat) > 0.25 && Math.abs(p2[0] - lat) > 0.25) {
        continue;
      }
      candidateChecked = true;
      evaluateSegment(p1, p2);
    }

    if (!candidateChecked || bestDist > 25) {
      for (let i = 0; i < points.length - 1; i++) {
        evaluateSegment(points[i], points[i + 1]);
      }
    }

    const isOffRoute = bestDist > 10.0;

    return {
      distanceKm: Math.round(bestDist * 100) / 100,
      distanceMiles: Math.round(bestDist * MILES_PER_KM * 100) / 100,
      projectedRouteKm: Math.round(bestKm * 10) / 10,
      projectedRouteMile: Math.round(bestMile * 10) / 10,
      isOffRoute,
      nearestPointOnTrail: bestPoint,
      nearestMile: Math.round(bestMile * 10) / 10,
      exactDistanceMeters: bestDist * 1000,
      exactProjectedMile: bestMile
    };
  }
}
