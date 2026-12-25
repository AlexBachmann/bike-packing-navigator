import { Injectable } from '@angular/core';
import {
  OsmTurnDefinition,
  RoadSnapResult,
  TurnCue,
  TurnDirection,
} from '../../data/models/ride-cockpit.model';
import {
  AnyTrackPointTuple,
  calculateBearing as geoCalculateBearing,
  calculateDeflectionAngle as geoCalculateDeflectionAngle,
  interpolateTrackPointAtMeters,
  interpolateTrackPointAtMile,
  normalizeBearing,
} from '../../data/math/geo-math';
import { METERS_PER_MILE } from '../../data/math/units';

export const CHORD_LENGTH_METERS = 25.0;
export const LOOKAHEAD_WINDOW_METERS = 100.0;
export const TURN_DISTANCE_CHUNKS = [100, 75, 50, 25, 10, 5] as const;

/**
 * Quantizes countdown distance to [100, 75, 50, 25, 10, 5] chunks based on closest interval midpoint.
 */
export function chunkTurnDistance(distance: number): number {
  if (distance >= 87.5) return 100;
  if (distance >= 62.5) return 75;
  if (distance >= 37.5) return 50;
  if (distance >= 17.5) return 25;
  if (distance >= 7.5) return 10;
  return 5;
}

export const MIN_TURN_DEFLECTION_DEG = 20.0;
export const ROAD_SNAP_MAX_DISTANCE_METERS = 20.0;
export const ROAD_SNAP_MAX_HEADING_DIFF_DEG = 45.0;

@Injectable({
  providedIn: 'root',
})
export class TurnGuidanceService {
  /**
   * Calculates initial forward azimuth / bearing in degrees [0, 360) from point 1 to point 2.
   */
  calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
    return geoCalculateBearing(lat1, lon1, lat2, lon2);
  }

  /**
   * Calculates signed deflection angle between two bearings in degrees [-180, +180].
   * Positive = clockwise / right turn; negative = counter-clockwise / left turn.
   */
  calculateDeflectionAngle(incomingBearing: number, outgoingBearing: number): number {
    return geoCalculateDeflectionAngle(incomingBearing, outgoingBearing);
  }

  /**
   * Classifies turn direction based on deflection angle:
   *  [20, 60): slight-right | [-60, -20): slight-left
   *  [60, 120): right       | [-120, -60): left
   *  >= 120: sharp-right    | <= -120: sharp-left
   */
  classifyDirection(deflectionDeg: number): TurnDirection | null {
    const absAngle = Math.abs(deflectionDeg);
    if (absAngle < MIN_TURN_DEFLECTION_DEG) {
      return null;
    }

    const isRight = deflectionDeg > 0;
    if (absAngle >= 120) {
      return isRight ? 'sharp-right' : 'sharp-left';
    } else if (absAngle >= 60) {
      return isRight ? 'right' : 'left';
    } else {
      return isRight ? 'slight-right' : 'slight-left';
    }
  }

  /**
   * Formats human-readable turn banner text according to user units.
   */
  formatTurnText(direction: TurnDirection, distanceMeters: number, unit: 'miles' | 'km'): string {
    return this.formatTurnTextWithRoad(direction, distanceMeters, unit);
  }

  /**
   * Formats human-readable turn banner text with optional road name and fork context.
   */
  formatTurnTextWithRoad(
    direction: TurnDirection,
    distanceMeters: number,
    unit: 'miles' | 'km',
    roadName?: string,
    junctionType?: string,
  ): string {
    const directionLabels: Record<TurnDirection, string> = {
      'slight-left': 'slight left',
      left: 'left',
      'sharp-left': 'sharp left',
      'slight-right': 'slight right',
      right: 'right',
      'sharp-right': 'sharp right',
    };

    const dirLabel = directionLabels[direction];
    const rawDist = unit === 'miles' ? distanceMeters * 1.09361 : distanceMeters;
    const chunkVal = chunkTurnDistance(rawDist);
    const unitLabel = unit === 'miles' ? 'yards' : 'meters';
    const distFormatted = `${chunkVal} ${unitLabel}`;

    const prefix = junctionType === 'fork' ? 'Fork' : 'Turn';

    if (roadName && roadName.trim().length > 0) {
      return `${prefix} ${dirLabel} onto ${roadName.trim()} in ${distFormatted}`;
    }

    return `${prefix} ${dirLabel} in ${distFormatted}`;
  }

  /**
   * Computes upcoming turn cue ahead of the rider based exclusively on authentic
   * OpenStreetMap decision points where there is a genuine option between two or more ways.
   * Uses binary search when turns are sorted ascending by `mile`.
   */
  computeTurnAheadFromJunctions(
    currentMile: number,
    turns: OsmTurnDefinition[],
    unit: 'miles' | 'km',
  ): TurnCue | null {
    if (!turns || turns.length === 0) {
      return null;
    }

    const currentMeters = currentMile * METERS_PER_MILE;
    const minWindowMile = (currentMeters - 5) / METERS_PER_MILE;
    const maxWindowMile = (currentMeters + LOOKAHEAD_WINDOW_METERS) / METERS_PER_MILE;

    let nextTurn: OsmTurnDefinition | null = null;
    let minDistanceMeters = Infinity;

    const consider = (turn: OsmTurnDefinition) => {
      const dist = turn.mile * METERS_PER_MILE - currentMeters;
      if (dist >= -5 && dist <= LOOKAHEAD_WINDOW_METERS) {
        if (dist >= 0 && (minDistanceMeters < 0 || dist < minDistanceMeters)) {
          minDistanceMeters = dist;
          nextTurn = turn;
        } else if (dist < 0 && minDistanceMeters === Infinity) {
          minDistanceMeters = dist;
          nextTurn = turn;
        }
      }
    };

    if (this.isSortedByMile(turns)) {
      let low = 0;
      let high = turns.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (turns[mid].mile < minWindowMile) {
          low = mid + 1;
        } else {
          high = mid;
        }
      }
      for (let i = low; i < turns.length && turns[i].mile <= maxWindowMile; i++) {
        consider(turns[i]);
      }
    } else {
      for (const turn of turns) {
        consider(turn);
      }
    }

    if (!nextTurn) {
      return null;
    }

    const chosen: OsmTurnDefinition = nextTurn;
    const distanceMeters = Math.max(0, minDistanceMeters);
    const displayText = this.formatTurnTextWithRoad(
      chosen.direction,
      distanceMeters,
      unit,
      chosen.roadName,
      chosen.junctionType,
    );

    return {
      direction: chosen.direction,
      distanceMeters: chunkTurnDistance(distanceMeters),
      displayText,
      turnCoords: chosen.coordinates,
      turnMile: chosen.mile,
      deflectionDeg: chosen.deflectionDeg,
      roadName: chosen.roadName,
      junctionType: chosen.junctionType,
      branchCount: chosen.branchCount,
    };
  }

  /**
   * Evaluates OpenStreetMap vector line features in the vicinity of turnCoords (within radiusMeters).
   * Returns true ONLY if 3 or more distinct direction branches radiate from the point.
   */
  hasMultipleWayOptions(
    turnCoords: [number, number],
    renderedFeatures: any[],
    radiusMeters: number = 25.0,
  ): boolean {
    if (!renderedFeatures || !Array.isArray(renderedFeatures) || renderedFeatures.length === 0) {
      return false;
    }

    const [turnLat, turnLon] = turnCoords;
    const toRad = Math.PI / 180;
    const cosLat = Math.cos(turnLat * toRad);
    const kx = cosLat * 111320.0;
    const ky = 110540.0;

    const nearbyBearings: number[] = [];

    for (const feature of renderedFeatures) {
      if (!feature || !feature.geometry) continue;
      const lineSegments = this.extractLineSegments(feature.geometry);

      for (const line of lineSegments) {
        if (!line || line.length < 2) continue;
        for (let i = 0; i < line.length - 1; i++) {
          const [lonA, latA] = line[i];
          const [lonB, latB] = line[i + 1];

          const xA = (lonA - turnLon) * kx;
          const yA = (latA - turnLat) * ky;
          const xB = (lonB - turnLon) * kx;
          const yB = (latB - turnLat) * ky;

          const dx = xB - xA;
          const dy = yB - yA;
          const lenSq = dx * dx + dy * dy;
          const t = lenSq > 0.0000001 ? Math.max(0, Math.min(1, (-xA * dx - yA * dy) / lenSq)) : 0;

          const qx = xA + t * dx;
          const qy = yA + t * dy;
          const dist = Math.sqrt(qx * qx + qy * qy);

          if (dist <= radiusMeters) {
            const b = this.calculateBearing(latA, lonA, latB, lonB);
            nearbyBearings.push(b);
            nearbyBearings.push(normalizeBearing(b + 180));
          }
        }
      }
    }

    const branches: number[] = [];
    for (const b of nearbyBearings) {
      if (!branches.some((eb) => Math.abs(this.calculateDeflectionAngle(eb, b)) < 30)) {
        branches.push(b);
      }
    }

    return branches.length >= 3;
  }

  /**
   * Computes upcoming turn cue ahead of the rider's current mile.
   * Supports both 5D tuples [lat, lon, ele, km, mi] and 7D guidance tuples
   * where index [6] holds the canonical route mile.
   */
  computeTurnAhead(
    currentMile: number,
    trackPoints: readonly AnyTrackPointTuple[],
    unit: 'miles' | 'km',
    osmTurns?: OsmTurnDefinition[],
  ): TurnCue | null {
    if (osmTurns && osmTurns.length > 0) {
      return this.computeTurnAheadFromJunctions(currentMile, osmTurns, unit);
    }

    if (!trackPoints || trackPoints.length < 3) {
      return null;
    }

    const is7D = trackPoints[0].length >= 7;
    const totalTrackMeters = trackPoints[trackPoints.length - 1][3] * 1000;
    const currentMeters = this.resolveCurrentMeters(currentMile, trackPoints, is7D);

    if (currentMeters >= totalTrackMeters - 15) {
      return null;
    }

    const windowStart = currentMeters - 5;
    const windowEnd = Math.min(totalTrackMeters, currentMeters + LOOKAHEAD_WINDOW_METERS);
    if (windowStart >= windowEnd) {
      return null;
    }

    const stepMeters = 5.0;
    let candidateTurn: {
      apexMeters: number;
      apexMile: number;
      peakDeflection: number;
      turnCoords: [number, number];
    } | null = null;

    let inTurnZone = false;
    let currentApexMeters = 0;
    let currentApexMile = 0;
    let currentPeakDeflection = 0;
    let currentTurnCoords: [number, number] = [0, 0];

    const alignedStart = Math.max(0, Math.ceil(windowStart / stepMeters) * stepMeters);
    for (let s = alignedStart; s <= windowEnd; s += stepMeters) {
      const pPre = interpolateTrackPointAtMeters(Math.max(0, s - CHORD_LENGTH_METERS), trackPoints)!;
      const pMid = interpolateTrackPointAtMeters(s, trackPoints)!;
      const pPost = interpolateTrackPointAtMeters(Math.min(totalTrackMeters, s + CHORD_LENGTH_METERS), trackPoints)!;

      const bIn = this.calculateBearing(pPre.lat, pPre.lon, pMid.lat, pMid.lon);
      const bOut = this.calculateBearing(pMid.lat, pMid.lon, pPost.lat, pPost.lon);
      const deflection = this.calculateDeflectionAngle(bIn, bOut);
      const absDeflection = Math.abs(deflection);

      if (absDeflection >= MIN_TURN_DEFLECTION_DEG) {
        if (!inTurnZone) {
          inTurnZone = true;
          currentApexMeters = s;
          currentApexMile = is7D ? pMid.mile : s / METERS_PER_MILE;
          currentPeakDeflection = deflection;
          currentTurnCoords = [pMid.lat, pMid.lon];
        } else if (absDeflection > Math.abs(currentPeakDeflection)) {
          currentApexMeters = s;
          currentApexMile = is7D ? pMid.mile : s / METERS_PER_MILE;
          currentPeakDeflection = deflection;
          currentTurnCoords = [pMid.lat, pMid.lon];
        }
      } else if (inTurnZone) {
        candidateTurn = {
          apexMeters: currentApexMeters,
          apexMile: currentApexMile,
          peakDeflection: currentPeakDeflection,
          turnCoords: currentTurnCoords,
        };
        break;
      }
    }

    if (inTurnZone && !candidateTurn) {
      candidateTurn = {
        apexMeters: currentApexMeters,
        apexMile: currentApexMile,
        peakDeflection: currentPeakDeflection,
        turnCoords: currentTurnCoords,
      };
    }

    if (!candidateTurn) {
      return null;
    }

    const direction = this.classifyDirection(candidateTurn.peakDeflection);
    if (!direction) {
      return null;
    }

    const distanceMeters = Math.max(0, candidateTurn.apexMeters - currentMeters);
    const displayText = this.formatTurnText(direction, distanceMeters, unit);

    return {
      direction,
      distanceMeters: chunkTurnDistance(distanceMeters),
      displayText,
      turnCoords: candidateTurn.turnCoords,
      turnMile: candidateTurn.apexMile,
      deflectionDeg: candidateTurn.peakDeflection,
    };
  }

  /**
   * Snaps GPS coordinates to vector map road/trail features within 20m and 45° heading alignment.
   */
  snapToTrail(
    coords: [number, number],
    heading: number,
    renderedFeatures: any[],
  ): [number, number] {
    return this.snapToTrailDetailed(coords, heading, renderedFeatures).coordinates;
  }

  /**
   * Detailed map matching implementation returning RoadSnapResult.
   */
  snapToTrailDetailed(
    coords: [number, number],
    heading: number,
    renderedFeatures: any[],
  ): RoadSnapResult {
    const rawCoords: [number, number] = [coords[0], coords[1]];

    if (!renderedFeatures || !Array.isArray(renderedFeatures) || renderedFeatures.length === 0) {
      return {
        snapped: false,
        coordinates: rawCoords,
        rawCoordinates: rawCoords,
        distanceMeters: 0,
      };
    }

    const [riderLat, riderLon] = coords;
    const toRad = Math.PI / 180;
    const cosLat = Math.cos(riderLat * toRad);
    const kx = cosLat * 111320.0;
    const ky = 110540.0;

    let bestDist = Infinity;
    let bestPoint: [number, number] = rawCoords;
    let bestHeadingDiff = Infinity;
    let matchedFeature: any = null;

    for (const feature of renderedFeatures) {
      if (!feature || !feature.geometry) continue;
      const lineSegments = this.extractLineSegments(feature.geometry);

      for (const line of lineSegments) {
        if (!line || line.length < 2) continue;

        for (let i = 0; i < line.length - 1; i++) {
          const [lonA, latA] = line[i];
          const [lonB, latB] = line[i + 1];

          const segBearing = this.calculateBearing(latA, lonA, latB, lonB);
          const diffFwd = Math.abs(this.calculateDeflectionAngle(heading, segBearing));
          const diffRev = Math.abs(this.calculateDeflectionAngle(heading, segBearing + 180));
          const minHeadingDiff = Math.min(diffFwd, diffRev);

          if (minHeadingDiff > ROAD_SNAP_MAX_HEADING_DIFF_DEG) {
            continue;
          }

          const xA = (lonA - riderLon) * kx;
          const yA = (latA - riderLat) * ky;
          const xB = (lonB - riderLon) * kx;
          const yB = (latB - riderLat) * ky;

          const dx = xB - xA;
          const dy = yB - yA;
          const lenSq = dx * dx + dy * dy;
          const t = lenSq > 0.0000001 ? Math.max(0, Math.min(1, (-xA * dx - yA * dy) / lenSq)) : 0;

          const qx = xA + t * dx;
          const qy = yA + t * dy;
          const dist = Math.sqrt(qx * qx + qy * qy);

          if (dist <= ROAD_SNAP_MAX_DISTANCE_METERS && dist < bestDist) {
            bestDist = dist;
            bestHeadingDiff = minHeadingDiff;
            bestPoint = [latA + t * (latB - latA), lonA + t * (lonB - lonA)];
            matchedFeature = feature;
          }
        }
      }
    }

    if (bestDist <= ROAD_SNAP_MAX_DISTANCE_METERS) {
      return {
        snapped: true,
        coordinates: bestPoint,
        rawCoordinates: rawCoords,
        distanceMeters: Math.round(bestDist * 10) / 10,
        headingDifferenceDeg: Math.round(bestHeadingDiff * 10) / 10,
        featureProperties: matchedFeature?.properties,
        layerId: matchedFeature?.layer?.id,
      };
    }

    return {
      snapped: false,
      coordinates: rawCoords,
      rawCoordinates: rawCoords,
      distanceMeters: bestDist === Infinity ? 0 : Math.round(bestDist * 10) / 10,
      headingDifferenceDeg:
        bestHeadingDiff === Infinity ? undefined : Math.round(bestHeadingDiff * 10) / 10,
    };
  }

  /**
   * Calculates the tangent bearing in degrees [0, 360) along the route at the given mile.
   */
  getRouteTangentBearing(
    trackPoints: readonly AnyTrackPointTuple[],
    targetMile: number,
    lookaheadMeters = 25.0,
    canonicalTotalMiles?: number,
  ): number {
    if (!trackPoints || trackPoints.length < 2) return 0;

    const is7D = trackPoints[0].length >= 7;
    const totalTrackMeters = trackPoints[trackPoints.length - 1][3] * 1000;
    const currentMeters = this.resolveCurrentMeters(
      targetMile,
      trackPoints,
      is7D,
      canonicalTotalMiles,
    );

    const forwardMeters = Math.min(totalTrackMeters, currentMeters + lookaheadMeters);
    if (forwardMeters > currentMeters + 0.1) {
      const p1 = this.interpolatePointAtDistance(trackPoints, currentMeters);
      const p2 = this.interpolatePointAtDistance(trackPoints, forwardMeters);
      return this.calculateBearing(p1[0], p1[1], p2[0], p2[1]);
    } else {
      const backwardMeters = Math.max(0, currentMeters - lookaheadMeters);
      const p1 = this.interpolatePointAtDistance(trackPoints, backwardMeters);
      const p2 = this.interpolatePointAtDistance(trackPoints, currentMeters);
      return this.calculateBearing(p1[0], p1[1], p2[0], p2[1]);
    }
  }

  /**
   * Linearly interpolates coordinate along route trackpoints at targetMile.
   */
  interpolatePointAtMile(
    trackPoints: readonly AnyTrackPointTuple[],
    targetMile: number,
    canonicalTotalMiles?: number,
  ): [number, number] {
    const pt = interpolateTrackPointAtMile(targetMile, trackPoints, canonicalTotalMiles);
    return pt ? [pt.lat, pt.lon] : [0, 0];
  }

  /**
   * Linearly interpolates coordinate along route trackpoints at targetMeters.
   */
  interpolatePointAtDistance(
    trackPoints: readonly AnyTrackPointTuple[],
    targetMeters: number,
  ): [number, number] {
    const pt = interpolateTrackPointAtMeters(targetMeters, trackPoints);
    return pt ? [pt.lat, pt.lon] : [0, 0];
  }

  private resolveCurrentMeters(
    targetMile: number,
    trackPoints: readonly AnyTrackPointTuple[],
    is7D: boolean,
    canonicalTotalMiles?: number,
  ): number {
    if (is7D) {
      const pt = interpolateTrackPointAtMile(targetMile, trackPoints);
      return pt ? pt.km * 1000 : 0;
    }

    let effectiveTarget = targetMile;
    const trackTotalMiles = trackPoints[trackPoints.length - 1][4];
    if (
      typeof canonicalTotalMiles === 'number' &&
      canonicalTotalMiles > 0 &&
      trackTotalMiles > 0 &&
      Math.abs(trackTotalMiles - canonicalTotalMiles) > 0.1
    ) {
      effectiveTarget = (targetMile / canonicalTotalMiles) * trackTotalMiles;
    }
    return Math.max(0, effectiveTarget * METERS_PER_MILE);
  }

  private isSortedByMile(turns: readonly OsmTurnDefinition[]): boolean {
    for (let i = 1; i < turns.length; i++) {
      if (turns[i].mile < turns[i - 1].mile) {
        return false;
      }
    }
    return true;
  }

  private extractLineSegments(geometry: any): number[][][] {
    if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      return [geometry.coordinates];
    }
    if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
      return geometry.coordinates;
    }
    return [];
  }
}
