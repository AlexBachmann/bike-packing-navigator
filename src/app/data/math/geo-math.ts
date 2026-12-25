/**
 * Pure geographic calculation utilities for distance, bearing, deflection,
 * wind decomposition, and track point interpolation.
 * Zero framework, DI, or browser-global dependencies.
 */

export const EARTH_RADIUS_METERS = 6371000;
export const EARTH_RADIUS_KM = 6371.0;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export interface RelativeWindComponents {
  headwindKmh: number;
  tailwindKmh: number;
  relativeAngleDeg: number;
}

export interface InterpolatedTrackPoint {
  lat: number;
  lon: number;
  ele: number;
  km: number;
  mile: number;
}

export type AnyTrackPointTuple = readonly [number, number, number, number, number, ...number[]];

/**
 * Calculates great-circle distance in meters between two coordinates using the Haversine formula.
 * Includes floating-point clamping to guard against NaN at antipodal boundaries.
 */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (lat1 === lat2 && lon1 === lon2) {
    return 0;
  }

  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;

  const sinDLat2 = Math.sin(dLat / 2);
  const sinDLon2 = Math.sin(dLon / 2);

  const a =
    sinDLat2 * sinDLat2 +
    Math.cos(phi1) * Math.cos(phi2) *
    sinDLon2 * sinDLon2;

  const clampedA = Math.max(0, Math.min(1, a));
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
}

/**
 * Calculates initial forward azimuth / bearing in degrees [0, 360) from point 1 to point 2.
 */
export function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (lat1 === lat2 && lon1 === lon2) {
    return 0;
  }

  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const deltaLambda = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);

  const bearingDeg = Math.atan2(y, x) * RAD_TO_DEG;
  return (bearingDeg % 360 + 360) % 360;
}

/**
 * Calculates signed deflection angle between two bearings in degrees [-180, +180].
 * Positive = clockwise / right turn; negative = counter-clockwise / left turn.
 */
export function calculateDeflectionAngle(incomingBearing: number, outgoingBearing: number): number {
  return ((outgoingBearing - incomingBearing + 540) % 360) - 180;
}

/**
 * Normalizes any angle in degrees to the range [0, 360).
 */
export function normalizeBearing(bearing: number): number {
  return ((bearing % 360) + 360) % 360;
}

/**
 * Calculates effective headwind and tailwind components along the rider travel bearing.
 * Meteorological wind direction is the direction FROM which the wind blows.
 */
export function calculateRelativeWind(
  travelBearing: number,
  windDirectionDeg: number,
  windSpeedKmh: number
): RelativeWindComponents {
  const diffDeg = ((windDirectionDeg - travelBearing + 540) % 360) - 180;
  const diffRad = diffDeg * DEG_TO_RAD;

  const headwindKmh = Math.round(windSpeedKmh * Math.cos(diffRad) * 10) / 10;
  const tailwindKmh = Math.round(-headwindKmh * 10) / 10;

  return {
    headwindKmh,
    tailwindKmh,
    relativeAngleDeg: Math.abs(diffDeg)
  };
}

/**
 * Interpolates route track point coordinates at a specific distance in km along a route.
 * Track points are tuples of [lat, lon, ele, cum_km, cum_mi, ...].
 * Performs binary search on cum_km and linearly interpolates.
 */
export function getCoordinateAtKm(
  km: number,
  trackPoints: readonly AnyTrackPointTuple[]
): { lat: number; lon: number; ele: number } {
  if (!trackPoints || trackPoints.length === 0) {
    return { lat: 0, lon: 0, ele: 0 };
  }
  if (km <= trackPoints[0][3]) {
    return { lat: trackPoints[0][0], lon: trackPoints[0][1], ele: trackPoints[0][2] };
  }
  const last = trackPoints[trackPoints.length - 1];
  if (km >= last[3]) {
    return { lat: last[0], lon: last[1], ele: last[2] };
  }

  let low = 0;
  let high = trackPoints.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (trackPoints[mid][3] <= km && trackPoints[mid + 1] && trackPoints[mid + 1][3] >= km) {
      const p1 = trackPoints[mid];
      const p2 = trackPoints[mid + 1];
      const span = Math.max(0.0001, p2[3] - p1[3]);
      const t = (km - p1[3]) / span;
      return {
        lat: p1[0] + t * (p2[0] - p1[0]),
        lon: p1[1] + t * (p2[1] - p1[1]),
        ele: p1[2] + t * (p2[2] - p1[2])
      };
    } else if (trackPoints[mid][3] < km) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return { lat: last[0], lon: last[1], ele: last[2] };
}

/**
 * Interpolates a track point at a target mile using binary search (O(log N)).
 * Supports both 5D tuples [lat, lon, ele, km, mi] and 7D guidance tuples
 * where index [6] holds the canonical route mile.
 * If `rawTotalMiles` is provided for a 5D guidance track whose total length differs
 * slightly from the raw GPX track, `targetMile` is proportionally scaled.
 */
export function interpolateTrackPointAtMile(
  targetMile: number,
  points: readonly AnyTrackPointTuple[],
  rawTotalMiles?: number
): InterpolatedTrackPoint | null {
  if (!points || points.length === 0) {
    return null;
  }

  const lastIdx = points.length - 1;
  const is7D = points[0].length >= 7;
  const mileIdx = is7D ? 6 : 4;

  let effectiveTarget = targetMile;
  if (!is7D && typeof rawTotalMiles === 'number' && rawTotalMiles > 0) {
    const trackTotalMiles = points[lastIdx][4];
    if (trackTotalMiles > 0 && Math.abs(trackTotalMiles - rawTotalMiles) > 0.1) {
      effectiveTarget = (targetMile / rawTotalMiles) * trackTotalMiles;
    }
  }

  if (points.length === 1 || effectiveTarget <= points[0][mileIdx]) {
    const first = points[0];
    return {
      lat: first[0],
      lon: first[1],
      ele: first[2],
      km: first[3],
      mile: first[mileIdx]
    };
  }

  if (effectiveTarget >= points[lastIdx][mileIdx]) {
    const last = points[lastIdx];
    return {
      lat: last[0],
      lon: last[1],
      ele: last[2],
      km: last[3],
      mile: last[mileIdx]
    };
  }

  let low = 0;
  let high = lastIdx;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid][mileIdx] <= effectiveTarget) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const idxA = Math.max(0, low - 1);
  const idxB = Math.min(lastIdx, idxA + 1);
  const pA = points[idxA];
  const pB = points[idxB];
  const span = pB[mileIdx] - pA[mileIdx];
  const t = span <= 1e-9 ? 0 : Math.max(0, Math.min(1, (effectiveTarget - pA[mileIdx]) / span));

  return {
    lat: pA[0] + t * (pB[0] - pA[0]),
    lon: pA[1] + t * (pB[1] - pA[1]),
    ele: pA[2] + t * (pB[2] - pA[2]),
    km: pA[3] + t * (pB[3] - pA[3]),
    mile: pA[mileIdx] + t * (pB[mileIdx] - pA[mileIdx])
  };
}

/**
 * Interpolates a track point at a target distance in meters using binary search (O(log N)).
 * Supports both 5D tuples [lat, lon, ele, km, mi] and 7D guidance tuples
 * where index [6] holds the canonical route mile (returned in `mile`).
 */
export function interpolateTrackPointAtMeters(
  targetMeters: number,
  points: readonly AnyTrackPointTuple[]
): InterpolatedTrackPoint | null {
  if (!points || points.length === 0) {
    return null;
  }

  const lastIdx = points.length - 1;
  const mileIdx = points[0].length >= 7 ? 6 : 4;
  const targetKm = targetMeters / 1000;

  if (points.length === 1 || targetKm <= points[0][3]) {
    const first = points[0];
    return {
      lat: first[0],
      lon: first[1],
      ele: first[2],
      km: first[3],
      mile: first[mileIdx]
    };
  }

  if (targetKm >= points[lastIdx][3]) {
    const last = points[lastIdx];
    return {
      lat: last[0],
      lon: last[1],
      ele: last[2],
      km: last[3],
      mile: last[mileIdx]
    };
  }

  let low = 0;
  let high = lastIdx;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid][3] <= targetKm) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const idxA = Math.max(0, low - 1);
  const idxB = Math.min(lastIdx, idxA + 1);
  const pA = points[idxA];
  const pB = points[idxB];
  const spanKm = pB[3] - pA[3];
  const t = spanKm <= 1e-9 ? 0 : Math.max(0, Math.min(1, (targetKm - pA[3]) / spanKm));

  return {
    lat: pA[0] + t * (pB[0] - pA[0]),
    lon: pA[1] + t * (pB[1] - pA[1]),
    ele: pA[2] + t * (pB[2] - pA[2]),
    km: pA[3] + t * (pB[3] - pA[3]),
    mile: pA[mileIdx] + t * (pB[mileIdx] - pA[mileIdx])
  };
}
