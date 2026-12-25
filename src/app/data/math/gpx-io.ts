/**
 * Pure GPX 1.1 serializer and parser (regex/tokenizer-based, NO DOMParser or browser globals).
 * Safe to run in SSR, Node/Vitest, and Web Workers.
 */

import { Climb, MountainPass } from '../models/elevation.model';
import { Milestone } from '../models/waypoint.model';
import { AnyTrackPointTuple, haversineMeters } from './geo-math';
import { FEET_PER_METER, METERS_PER_MILE, MILES_PER_KM } from './units';

export interface ParsedGpxRoute {
  name: string;
  trackPoints: [number, number, number, number, number][];
  totalKm: number;
  totalMiles: number;
  elevationGainM: number;
  elevationLossM: number;
  lowestEleM: number;
  highestEleM: number;
  bounds: [[number, number], [number, number]];
  climbs: Climb[];
  passes: MountainPass[];
  milestones: Milestone[];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Serializes a route track into valid, XML-escaped GPX 1.1 XML.
 */
export function serializeRouteToGpx(
  name: string,
  points: readonly AnyTrackPointTuple[]
): string {
  const safeName = escapeXml(name || 'Route');
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Bikepack Navigator" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${safeName}</name>`,
    '    <trkseg>'
  ];

  for (const pt of points || []) {
    const lat = Number.isFinite(pt[0]) ? pt[0].toFixed(6) : '0.000000';
    const lon = Number.isFinite(pt[1]) ? pt[1].toFixed(6) : '0.000000';
    const ele = Number.isFinite(pt[2]) ? pt[2].toFixed(1) : '0.0';
    lines.push(`      <trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele></trkpt>`);
  }

  lines.push('    </trkseg>', '  </trk>', '</gpx>');
  return lines.join('\n');
}

function detectClimbsFromTrack(
  points: [number, number, number, number, number][]
): { climbs: Climb[]; passes: MountainPass[] } {
  if (points.length < 3) return { climbs: [], passes: [] };

  const climbs: Climb[] = [];
  const passes: MountainPass[] = [];
  const MIN_GAIN_M = 120;
  const DESCENT_BREAK_M = 45;

  let startIdx = 0;
  let peakIdx = 0;
  let lowAfterStart = points[0][2];
  let inClimb = false;

  const finalizeClimb = (sIdx: number, pIdx: number) => {
    const startPt = points[sIdx];
    const peakPt = points[pIdx];
    const gainM = peakPt[2] - startPt[2];
    const lenKm = Math.max(0.1, peakPt[3] - startPt[3]);
    if (gainM < MIN_GAIN_M || lenKm < 0.3) return;

    const avgGrade = Math.round(((gainM / (lenKm * 1000)) * 100) * 10) / 10;
    let maxGrade = avgGrade;
    for (let k = sIdx; k < pIdx; k++) {
      const segDistM = (points[k + 1][3] - points[k][3]) * 1000;
      if (segDistM >= 25) {
        const g = ((points[k + 1][2] - points[k][2]) / segDistM) * 100;
        if (g > maxGrade && g < 35) maxGrade = Math.round(g * 10) / 10;
      }
    }

    const idx = climbs.length + 1;
    const difficulty: 'moderate' | 'difficult' | 'extreme' =
      gainM >= 600 || avgGrade >= 9 ? 'extreme' : gainM >= 300 || avgGrade >= 6 ? 'difficult' : 'moderate';
    const climbId = `custom-climb-${idx}`;
    const passId = `custom-pass-${idx}`;

    climbs.push({
      id: climbId,
      name: `Climb ${idx}`,
      state: '',
      startMile: startPt[4],
      endMile: peakPt[4],
      startKm: startPt[3],
      endKm: peakPt[3],
      lengthMiles: Math.round((peakPt[4] - startPt[4]) * 10) / 10,
      lengthKm: Math.round(lenKm * 10) / 10,
      startElevationMeters: Math.round(startPt[2]),
      summitElevationMeters: Math.round(peakPt[2]),
      startElevationFeet: Math.round(startPt[2] * FEET_PER_METER),
      summitElevationFeet: Math.round(peakPt[2] * FEET_PER_METER),
      elevationGainMeters: Math.round(gainM),
      elevationGainFeet: Math.round(gainM * FEET_PER_METER),
      avgGradePercent: avgGrade,
      maxGradePercent: maxGrade,
      isIconic: gainM >= 600,
      passId,
      difficulty
    });

    passes.push({
      id: passId,
      name: `Summit ${idx}`,
      state: '',
      routeMile: peakPt[4],
      routeKm: peakPt[3],
      elevationMeters: Math.round(peakPt[2]),
      elevationFeet: Math.round(peakPt[2] * FEET_PER_METER),
      lat: peakPt[0],
      lon: peakPt[1],
      difficulty,
      notes: '',
      climb_id: climbId
    });
  };

  for (let i = 1; i < points.length; i++) {
    const ele = points[i][2];
    if (!inClimb) {
      if (ele < lowAfterStart) {
        lowAfterStart = ele;
        startIdx = i;
      } else if (ele - lowAfterStart >= 30) {
        inClimb = true;
        peakIdx = i;
      }
    } else {
      if (ele >= points[peakIdx][2]) {
        peakIdx = i;
      } else if (points[peakIdx][2] - ele >= DESCENT_BREAK_M) {
        finalizeClimb(startIdx, peakIdx);
        inClimb = false;
        lowAfterStart = ele;
        startIdx = i;
        peakIdx = i;
      }
    }
  }

  if (inClimb) {
    finalizeClimb(startIdx, peakIdx);
  }

  return { climbs, passes };
}

/**
 * Parses a GPX 1.1 XML string (supporting `<trkpt>` and `<rtept>` fallback) using a pure
 * regex tokenizer with zero DOM dependencies.
 */
export function parseGpxXml(xmlText: string): ParsedGpxRoute {
  if (!xmlText || typeof xmlText !== 'string') {
    throw new Error('GPX input is empty');
  }

  const nameMatch =
    xmlText.match(/<trk>[\s\S]*?<name[^>]*>([\s\S]*?)<\/name>/i) ??
    xmlText.match(/<name[^>]*>([\s\S]*?)<\/name>/i);
  const name = nameMatch ? unescapeXml(nameMatch[1].trim()) : 'Custom GPX Route';

  const extractPoints = (tag: 'trkpt' | 'rtept') => {
    const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>|<${tag}\\b([^>]*)\\/\\s*>`, 'gi');
    const raw: { lat: number; lon: number; ele: number }[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(xmlText)) !== null) {
      const attrs = match[1] || match[3] || '';
      const body = match[2] || '';
      const latMatch = attrs.match(/\blat\s*=\s*["']([^"']+)["']/i);
      const lonMatch = attrs.match(/\blon\s*=\s*["']([^"']+)["']/i);
      if (!latMatch || !lonMatch) continue;
      const lat = parseFloat(latMatch[1]);
      const lon = parseFloat(lonMatch[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const eleMatch = body.match(/<ele[^>]*>([^<]+)<\/ele>/i);
      const ele = eleMatch ? parseFloat(eleMatch[1]) : 0;
      raw.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0 });
    }
    return raw;
  };

  let rawPoints = extractPoints('trkpt');
  if (rawPoints.length < 2) {
    rawPoints = extractPoints('rtept');
  }
  if (rawPoints.length < 2) {
    throw new Error('GPX file must contain at least 2 track or route points');
  }

  const trackPoints: [number, number, number, number, number][] = [];
  let cumKm = 0;
  let elevationGainM = 0;
  let elevationLossM = 0;
  let minLat = rawPoints[0].lat;
  let maxLat = rawPoints[0].lat;
  let minLon = rawPoints[0].lon;
  let maxLon = rawPoints[0].lon;
  let lowestEleM = rawPoints[0].ele;
  let highestEleM = rawPoints[0].ele;

  for (let i = 0; i < rawPoints.length; i++) {
    const cur = rawPoints[i];
    if (i > 0) {
      const prev = rawPoints[i - 1];
      const distM = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
      cumKm += distM / 1000;
      const dEle = cur.ele - prev.ele;
      if (dEle > 0) elevationGainM += dEle;
      else elevationLossM += Math.abs(dEle);
    }

    if (cur.lat < minLat) minLat = cur.lat;
    if (cur.lat > maxLat) maxLat = cur.lat;
    if (cur.lon < minLon) minLon = cur.lon;
    if (cur.lon > maxLon) maxLon = cur.lon;
    if (cur.ele < lowestEleM) lowestEleM = cur.ele;
    if (cur.ele > highestEleM) highestEleM = cur.ele;

    const cumMi = cumKm * MILES_PER_KM;
    trackPoints.push([
      cur.lat,
      cur.lon,
      cur.ele,
      Math.round(cumKm * 1000) / 1000,
      Math.round(cumMi * 1000) / 1000
    ]);
  }

  const totalKm = Math.round(cumKm * 10) / 10;
  const totalMiles = Math.round(((cumKm * 1000) / METERS_PER_MILE) * 10) / 10;
  const { climbs, passes } = detectClimbsFromTrack(trackPoints);

  const milestones: Milestone[] = [
    { name: 'Start', mile: 0, type: 'start' },
    { name: 'Finish', mile: totalMiles, type: 'finish' }
  ];

  return {
    name,
    trackPoints,
    totalKm,
    totalMiles,
    elevationGainM: Math.round(elevationGainM),
    elevationLossM: Math.round(elevationLossM),
    lowestEleM: Math.round(lowestEleM),
    highestEleM: Math.round(highestEleM),
    bounds: [
      [minLat, minLon],
      [maxLat, maxLon]
    ],
    climbs,
    passes,
    milestones
  };
}
