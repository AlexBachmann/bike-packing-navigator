import { Injectable } from '@angular/core';
import { haversineMeters } from '../../data/math/geo-math';
import { KM_PER_MILE, METERS_PER_MILE } from '../../data/math/units';
import { Place, PlaceCategory, getCategoryBadge } from '../../data/models/waypoint.model';

export { METERS_PER_MILE } from '../../data/math/units';

export const PROXIMITY_TRIGGER_METERS = 1000;
export const PROXIMITY_DISMISSAL_METERS = -25;
export const RADIAL_PROXIMITY_THRESHOLD_METERS = 250;
export const LOOKAHEAD_MIN_DISTANCE_MILES = 1.0;
export const START_PROXIMITY_SUPPRESSION_METERS = 50;

export const PROXIMITY_DISTANCE_CHUNKS = [
  '1k',
  '750m',
  '500m',
  '250m',
  '100m',
  '50m',
  '25m',
  'here',
] as const;

export type ProximityDistanceChunk = (typeof PROXIMITY_DISTANCE_CHUNKS)[number];

export function chunkProximityDistance(distanceMeters: number, unit: 'miles' | 'km'): string {
  if (unit === 'miles') {
    const y = distanceMeters * 1.09361;
    if (y >= 875) return '1k yd';
    if (y >= 625) return '750 yd';
    if (y >= 375) return '500 yd';
    if (y >= 175) return '250 yd';
    if (y >= 75) return '100 yd';
    if (y >= 37.5) return '50 yd';
    if (y >= 12.5) return '25 yd';
    return 'here';
  } else {
    if (distanceMeters >= 875) return '1k';
    if (distanceMeters >= 625) return '750m';
    if (distanceMeters >= 375) return '500m';
    if (distanceMeters >= 175) return '250m';
    if (distanceMeters >= 75) return '100m';
    if (distanceMeters >= 37.5) return '50m';
    if (distanceMeters >= 12.5) return '25m';
    return 'here';
  }
}

export const WATER_RESUPPLY_CATEGORIES = new Set<string>([
  'water',
  'campground',
  'gas_station',
  'town',
  'grocery',
]);

export interface ProximityAlert {
  id: string;
  name: string;
  category: PlaceCategory | string;
  type: string;
  distanceMeters: number;
  displayDistanceMeters: number;
  chunk: string;
  lookaheadDistanceMiles: number | null;
  lookaheadDistanceKm: number | null;
  nextPlace: Place | null;
  displayText: string;
  icon: string;
  badgeClass: string;
  waterSafetyBadge?: string;
}

export function normalizeCategory(cat: string): string {
  const lower = (cat || '').toLowerCase().trim().replace(/[-_]/g, ' ');
  if (lower === 'gas station') return 'gas_station';
  if (lower === 'grocery store' || lower === 'grocery') return 'grocery';
  if (lower === 'laundry' || lower === 'laundromat') return 'laundromat';
  if (
    lower === 'campground' ||
    lower === 'recreation site' ||
    lower === 'rec site' ||
    lower === 'camping'
  ) {
    return 'campground';
  }
  if (lower === 'bike shop') return 'bike_shop';
  return lower.replace(/\s+/g, '_');
}

function getWaterSafetyBadge(place: Place, normCat: string): string | undefined {
  if (normCat !== 'water') return undefined;
  const rel = (place.reliability || '').toLowerCase().trim();
  if (rel === 'seasonal') {
    return 'Seasonal';
  }
  if (place.treatment_required === true || rel === 'treatment_required') {
    return 'Filter/Boil';
  }
  return undefined;
}

export function findNextLookahead(
  currentPlace: Place,
  riderMile: number,
  allPlaces: Place[],
): { distanceMiles: number; distanceKm: number; place: Place } | null {
  if (!allPlaces || allPlaces.length === 0) return null;

  const normCat = normalizeCategory(currentPlace.category);
  const isWater = normCat === 'water';

  let closestNext: Place | null = null;
  let minDeltaMiles = Infinity;

  for (const p of allPlaces) {
    if (p.id === currentPlace.id) continue;

    const deltaMiles = p.route_mile - riderMile;
    if (deltaMiles <= LOOKAHEAD_MIN_DISTANCE_MILES + 1e-9) {
      continue;
    }

    const pCat = normalizeCategory(p.category);
    const matches = isWater ? WATER_RESUPPLY_CATEGORIES.has(pCat) : pCat === normCat;

    if (matches && deltaMiles < minDeltaMiles) {
      minDeltaMiles = deltaMiles;
      closestNext = p;
    }
  }

  if (!closestNext || minDeltaMiles === Infinity) {
    return null;
  }

  return {
    distanceMiles: minDeltaMiles,
    distanceKm: minDeltaMiles * KM_PER_MILE,
    place: closestNext,
  };
}

export function formatAlertText(
  _place: Place,
  distanceMeters: number,
  lookahead: { distanceMiles: number; distanceKm: number; place: Place } | null,
  unit: 'miles' | 'km',
): string {
  const chunk = chunkProximityDistance(distanceMeters, unit);

  let nextStr = '';
  if (lookahead) {
    if (unit === 'km') {
      const km = lookahead.distanceKm;
      const kmFormatted = km < 10 ? km.toFixed(1) : Math.round(km).toString();
      nextStr = ` (next in ${kmFormatted} km)`;
    } else {
      const mi = lookahead.distanceMiles;
      const miFormatted = mi < 10 ? mi.toFixed(1) : Math.round(mi).toString();
      nextStr = ` (next in ${miFormatted} mi)`;
    }
  }

  if (chunk === 'here') {
    return `here${nextStr}`;
  }

  return `in ${chunk}${nextStr}`;
}

export function computeProximityAlerts(
  riderMile: number,
  places: Place[],
  unit: 'miles' | 'km',
  riderCoords?: [number, number] | null,
): ProximityAlert[] {
  if (!places || places.length === 0) return [];

  const riderDistanceMeters = riderMile * METERS_PER_MILE;
  if (riderDistanceMeters <= START_PROXIMITY_SUPPRESSION_METERS + 1e-6) {
    return [];
  }

  const qualifying: { place: Place; distanceMeters: number; normCat: string }[] = [];
  for (const p of places) {
    const deltaMiles = p.route_mile - riderMile;
    let distanceMeters = deltaMiles * METERS_PER_MILE;
    let inWindow =
      distanceMeters >= PROXIMITY_DISMISSAL_METERS - 1e-6 &&
      distanceMeters <= PROXIMITY_TRIGGER_METERS + 1e-6;

    if (
      !inWindow &&
      riderCoords &&
      p.location &&
      Number.isFinite(riderCoords[0]) &&
      Number.isFinite(riderCoords[1])
    ) {
      const radialMeters = haversineMeters(
        riderCoords[0],
        riderCoords[1],
        p.location.lat,
        p.location.lon,
      );
      if (radialMeters <= RADIAL_PROXIMITY_THRESHOLD_METERS) {
        distanceMeters = radialMeters;
        inWindow = true;
      }
    }

    if (inWindow) {
      qualifying.push({
        place: p,
        distanceMeters,
        normCat: normalizeCategory(p.category),
      });
    }
  }

  if (qualifying.length === 0) return [];

  const byCategory = new Map<string, { place: Place; distanceMeters: number; normCat: string }>();
  for (const item of qualifying) {
    const existing = byCategory.get(item.normCat);
    if (!existing || Math.abs(item.distanceMeters) < Math.abs(existing.distanceMeters)) {
      byCategory.set(item.normCat, item);
    }
  }

  const deduplicated = Array.from(byCategory.values());
  const isTier1 = (cat: string) => cat === 'water' || cat === 'campground';
  const tier1 = deduplicated
    .filter((i) => isTier1(i.normCat))
    .sort((a, b) => Math.abs(a.distanceMeters) - Math.abs(b.distanceMeters));
  const tier2 = deduplicated
    .filter((i) => !isTier1(i.normCat))
    .sort((a, b) => Math.abs(a.distanceMeters) - Math.abs(b.distanceMeters));

  const selected: { place: Place; distanceMeters: number; normCat: string }[] = [];
  for (const item of tier1) {
    if (selected.length < 2) selected.push(item);
  }
  for (const item of tier2) {
    if (selected.length < 2) selected.push(item);
  }

  selected.sort((a, b) => Math.abs(a.distanceMeters) - Math.abs(b.distanceMeters));

  return selected.map((item) => {
    const nextResult = findNextLookahead(item.place, riderMile, places);
    const displayText = formatAlertText(item.place, item.distanceMeters, nextResult, unit);
    const badge = getCategoryBadge(item.place.category);
    const waterSafetyBadge = getWaterSafetyBadge(item.place, item.normCat);

    return {
      id: item.place.id,
      name: item.place.name,
      category: item.place.category,
      type: item.place.type,
      distanceMeters: item.distanceMeters,
      displayDistanceMeters: Math.max(0, Math.round(item.distanceMeters)),
      chunk: chunkProximityDistance(item.distanceMeters, unit),
      lookaheadDistanceMiles: nextResult ? nextResult.distanceMiles : null,
      lookaheadDistanceKm: nextResult ? nextResult.distanceKm : null,
      nextPlace: nextResult ? nextResult.place : null,
      displayText,
      icon: badge.icon,
      badgeClass: badge.badgeClass,
      ...(waterSafetyBadge ? { waterSafetyBadge } : {}),
    };
  });
}

@Injectable({
  providedIn: 'root',
})
export class ProximityAlertService {
  computeAlerts(
    riderMile: number,
    places: Place[],
    unit: 'miles' | 'km',
    riderCoords?: [number, number] | null,
  ): ProximityAlert[] {
    return computeProximityAlerts(riderMile, places, unit, riderCoords);
  }
}
