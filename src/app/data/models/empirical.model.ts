/**
 * Pure TypeScript models for compiled empirical race-telemetry datasets.
 * Zero Angular DI, zero browser globals.
 */

/** Global empirical physics curves replacing hardcoded heuristics */
export interface EmpiricalPhysicsModel {
  version: number;
  sampleRiders: number;
  yearsCovered: [number, number];
  effortByGrade: Array<{
    gradePct: number;
    powerMultiplier: number;
    sampleCount: number;
  }>;
  fatigueByDay: Array<{
    day: number;
    powerMultiplier: number;
    iqr: [number, number];
  }>;
  altitudeFactor: Array<{
    elevationM: number;
    freshMultiplier: number;
    acclimatizedMultiplier: number;
  }>;
  nightMultiplier: {
    paved: number;
    gravel: number;
    roughSingletrack: number;
    steepDescent: number;
  };
  ftpCalibration?: {
    anchorCount: number;
    sustainableFractionByTargetDays: Array<{
      targetDays: number;
      ftpFraction: number;
    }>;
  };
}

/**
 * Compact 1 km segment profile tuple for fast O(1) cursor lookup:
 * [startKm, endKm, empiricalCrr, speedRatioP50, habProbAll, habProbFast,
 *  habFloorKmh, descentCapKmh, weatherVulnerability, nbSbRatio, sampleCount]
 */
export type EmpiricalSegmentTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
  number,
  number | null,
  number
];

export interface EmpiricalSegmentsFile {
  binSizeKm: number;
  segments: EmpiricalSegmentTuple[];
}

export interface BivvyCluster {
  id: string;
  lat: number;
  lng: number;
  routeKm: number;
  kind: 'town' | 'wild_bivvy';
  nearestPlaceName: string | null;
  uniqueRiders: number;
  yearsActive: number;
  sleepHoursP25: number;
  sleepHoursP50: number;
  sleepHoursP75: number;
  fastRiderSleepP50: number | null;
}

export interface TownTaxProfile {
  placeName: string;
  routeKm: number;
  stopRatePct: number;
  dwellMinutesP25: number;
  dwellMinutesP50: number;
  dwellMinutesP75: number;
  overnightTrapByArrivalHour: number[];
}

export interface HiddenStopCandidate {
  id: string;
  lat: number;
  lng: number;
  routeKm: number;
  uniqueRiders: number;
  yearsActive: number;
  medianDwellMinutes: number;
  nearestKnownPoiKm: number;
}

export interface EmpiricalStopsFile {
  bivvyClusters: BivvyCluster[];
  townTax: TownTaxProfile[];
  hiddenCandidates: HiddenStopCandidate[];
}

export interface EmpiricalHazardsFile {
  scratchBinSizeKm: number;
  scratchCountsByBin: number[];
  scratchHotspots: Array<{
    routeKm: number;
    label: string;
    scratchCount: number;
    pctOfStarters: number;
  }>;
  navigationTraps: Array<{
    id: string;
    routeKm: number;
    lat: number;
    lng: number;
    nearestTurnIndex: number | null;
    affectedRiders: number;
    yearsObserved: number;
    medianDetourMeters: number;
    medianLostSeconds: number;
  }>;
  historicalReroutes: Array<{
    id: string;
    startKm: number;
    endKm: number;
    years: number[];
    riderCount: number;
    deltaKm: number;
    coordinates: [number, number][]; // [lng, lat] for MapLibre GeoJSON
  }>;
}

export interface CohortArchetype {
  id: string;
  label: string;
  riderCount: number;
  finishHoursP10: number;
  finishHoursP50: number;
  finishHoursP90: number;
  runPctP50: number;
  dailyKmP25: number;
  dailyKmP50: number;
  dailyKmP75: number;
  sleepHoursPerDayP50: number;
  /** Elapsed hours at every 50 km grid point: [km, p10h, p50h, p90h] */
  progressCurve: Array<[number, number, number, number]>;
  typicalDayEnds: Array<{
    day: number;
    routeKmP50: number;
    townName: string | null;
  }>;
}

export interface EmpiricalCohortsFile {
  checkpoints: Array<{
    name: string;
    routeKm: number;
    p10Hours: number;
    p50Hours: number;
    p90Hours: number;
  }>;
  archetypes: CohortArchetype[];
}

export interface EmpiricalClimbStats {
  climbId: string;
  validAttempts: number;
  durationSecP10: number;
  durationSecP50: number;
  durationSecP90: number;
  singlespeedP50Sec: number | null;
  midClimbStopPct: number;
  arrivalHourHistogram: number[];
  leaderboard: Array<{
    rank: number;
    name: string;
    slug: string;
    year: number;
    category: string | null;
    durationSec: number;
    avgSpeedKmh: number;
    vamMetersPerHour: number;
    uncertaintySec: number;
  }>;
  /** Compact all-time tail entries beyond leaderboard: [durationSec, name, year] */
  tailRanks?: Array<[number, string, number]>;
}

export interface GhostIndexEntry {
  id: string;
  label: string;
  kind: 'rider' | 'synthetic_cohort';
  year: number | null;
  category: string | null;
  finishSeconds: number;
  runPct: number | null;
  file: string;
}

export interface GhostIndexFile {
  ghosts: GhostIndexEntry[];
}

/** Lazy-loaded compact ghost track: [elapsedSec, routeKm, stopped(0|1)] */
export interface GhostTrackFile {
  id: string;
  label: string;
  samples: Array<[number, number, 0 | 1]>;
}

export interface RouteEmpiricalBundle {
  physicsModel: EmpiricalPhysicsModel;
  segments: EmpiricalSegmentsFile;
  stops: EmpiricalStopsFile;
  hazards: EmpiricalHazardsFile;
  cohorts: EmpiricalCohortsFile;
  climbs: EmpiricalClimbStats[];
  ghostIndex: GhostIndexFile;
}

export interface EmpiricalSegmentView {
  startKm: number;
  endKm: number;
  empiricalCrr: number;
  speedRatioP50: number;
  habProbAll: number;
  habProbFast: number;
  habFloorKmh: number | null;
  descentCapKmh: number | null;
  weatherVulnerability: number;
  nbSbRatio: number | null;
  sampleCount: number;
}
