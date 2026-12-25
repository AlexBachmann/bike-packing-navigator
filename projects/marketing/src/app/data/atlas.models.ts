/**
 * Pure TypeScript models for the Marketing Route Atlas & Hero Slider.
 * Zero Angular DI, zero browser globals.
 */

export interface HeroSlideItem {
  readonly id: string;
  readonly indexLabel: string;
  readonly shortTab: string;
  readonly eyebrow: string;
  readonly headline: string;
  readonly highlight: string;
  readonly description: string;
  readonly primaryCtaLabel: string;
  readonly primaryCtaHref: string;
  readonly primaryCtaRouterLink?: string;
  readonly secondaryCtaLabel: string;
  readonly secondaryCtaRouterLink: string;
  readonly secondaryCtaFragment?: string;
  readonly imageDesktop: string;
  readonly imageMobile: string;
  readonly imageAlt: string;
  readonly metrics: readonly {
    readonly label: string;
    readonly value: string;
    readonly tone: 'emerald' | 'cyan' | 'amber' | 'rose';
  }[];
  readonly accentClass: string;
}

export interface AtlasEmpiricalSummary {
  readonly sampleRiders: number;
  readonly yearsCovered: readonly [number, number];
  readonly climbsWithLeaderboards: number;
  readonly navTrapCount: number;
  readonly bivvyClusterCount: number;
}

export interface AtlasRouteCard {
  readonly routeSlug: string;
  readonly routeId: string;
  readonly name: string;
  readonly shortName: string;
  readonly badge: string;
  readonly startLocation: string;
  readonly endLocation: string;
  readonly description: string;
  readonly distanceKm: number;
  readonly elevationGainM: number;
  readonly highestElevationM: number;
  readonly highestPoint: string;
  readonly climbCount: number;
  readonly townCount: number;
  readonly poiCount: number;
  readonly gpxUrl: string;
  readonly gpxSizeBytes: number;
  readonly hasEmpirical: boolean;
  readonly empiricalSummary: AtlasEmpiricalSummary | null;
  readonly previewTrack: readonly (readonly [number, number])[];
}

export interface AtlasIndexData {
  readonly version: number;
  readonly routeCount: number;
  readonly totalClimbs: number;
  readonly totalTowns: number;
  readonly routes: readonly AtlasRouteCard[];
}

export interface AtlasProfilePoint {
  readonly km: number;
  readonly ele: number;
  readonly gradePct: number;
  readonly hab: boolean;
}

/** [lat, lon, eleM, km] */
export type AtlasTrackPoint = readonly [number, number, number, number];

export interface AtlasClimbHabStats {
  readonly hasHikeABike: boolean;
  readonly maxHabProbAll: number;
  readonly maxHabProbFast: number;
  readonly habFloorKmh: number | null;
  readonly habStartKm: number | null;
  readonly habEndKm: number | null;
}

export interface AtlasClimbSummary {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly category: string;
  readonly startKm: number;
  readonly endKm: number;
  readonly lengthKm: number;
  readonly elevationGainM: number;
  readonly avgGradePct: number;
  readonly maxGradePct: number;
  readonly startEleM: number;
  readonly summitEleM: number;
  readonly isIconic: boolean;
  readonly hasHikeABike: boolean;
  readonly maxHabProbAll: number;
  readonly hasLeaderboard: boolean;
  readonly attemptCount: number;
  readonly recordSec: number | null;
  readonly recordRider: string | null;
  readonly recordYear: number | null;
}

export interface AtlasTownSummary {
  readonly name: string;
  readonly slug: string;
  readonly routeKm: number;
  readonly lat: number;
  readonly lon: number;
  readonly poiCount: number;
  readonly categoryCounts: Readonly<Record<string, number>>;
  readonly stopRatePct: number | null;
  readonly dwellMinutesP50: number | null;
  readonly dwellMinutesP25: number | null;
  readonly dwellMinutesP75: number | null;
}

export interface AtlasRouteDetail extends Omit<AtlasRouteCard, 'previewTrack'> {
  readonly iconicCheckpoints: readonly string[];
  readonly bounds: readonly (readonly [number, number])[];
  readonly track: readonly AtlasTrackPoint[];
  readonly profile: readonly AtlasProfilePoint[];
  readonly climbs: readonly AtlasClimbSummary[];
  readonly towns: readonly AtlasTownSummary[];
}

export interface AtlasLeaderboardEntry {
  readonly rank: number;
  readonly name: string;
  readonly slug: string;
  readonly year: number;
  readonly category: string;
  readonly durationSec: number;
  readonly avgSpeedKmh: number;
  readonly vamMetersPerHour: number;
  readonly uncertaintySec: number;
}

export interface AtlasClimbDetail {
  readonly route: {
    readonly routeSlug: string;
    readonly routeId: string;
    readonly name: string;
    readonly shortName: string;
    readonly badge: string;
    readonly hasEmpirical: boolean;
    readonly gpxUrl: string;
  };
  readonly climb: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly category: string;
    readonly startKm: number;
    readonly endKm: number;
    readonly lengthKm: number;
    readonly elevationGainM: number;
    readonly avgGradePct: number;
    readonly maxGradePct: number;
    readonly startEleM: number;
    readonly summitEleM: number;
    readonly isIconic: boolean;
    readonly surfaceSummary: string;
    readonly parkName: string;
    readonly trailName: string;
    readonly landmark: string;
    readonly state: string;
    readonly notes: string;
    readonly hab: AtlasClimbHabStats;
  };
  readonly profile: readonly AtlasProfilePoint[];
  readonly track: readonly AtlasTrackPoint[];
  readonly empirical: {
    readonly validAttempts: number;
    readonly durationSecP10: number | null;
    readonly durationSecP50: number | null;
    readonly durationSecP90: number | null;
    readonly singlespeedP50Sec: number | null;
    readonly midClimbStopPct: number;
    readonly arrivalHourHistogram: readonly number[];
    readonly leaderboard: readonly AtlasLeaderboardEntry[];
    readonly sampleRiders: number | null;
    readonly yearsCovered: readonly [number, number] | null;
  } | null;
  readonly prevClimb: {
    readonly slug: string;
    readonly name: string;
    readonly category: string;
  } | null;
  readonly nextClimb: {
    readonly slug: string;
    readonly name: string;
    readonly category: string;
  } | null;
}

export type AtlasPlaceGroup =
  | 'grocery'
  | 'lodging'
  | 'campground'
  | 'bike_shop'
  | 'dining'
  | 'water'
  | 'services'
  | 'other';

export interface AtlasTownPlace {
  readonly id: string;
  readonly name: string;
  readonly group: AtlasPlaceGroup;
  readonly rawCategory: string;
  readonly type: string;
  readonly lat: number;
  readonly lon: number;
  readonly distanceToTrailKm: number;
  readonly routeKm: number;
  readonly address: string;
  readonly openingHours: readonly string[];
  readonly mapsUrl: string;
}

export interface AtlasTownDetail {
  readonly route: {
    readonly routeSlug: string;
    readonly routeId: string;
    readonly name: string;
    readonly shortName: string;
    readonly badge: string;
    readonly hasEmpirical: boolean;
    readonly gpxUrl: string;
  };
  readonly town: {
    readonly name: string;
    readonly slug: string;
    readonly routeKm: number;
    readonly lat: number;
    readonly lon: number;
    readonly poiCount: number;
    readonly categoryCounts: Readonly<Record<string, number>>;
    readonly townTax: {
      readonly placeName: string;
      readonly routeKm: number;
      readonly stopRatePct: number;
      readonly dwellMinutesP25: number;
      readonly dwellMinutesP50: number;
      readonly dwellMinutesP75: number;
      readonly overnightTrapByArrivalHour: readonly number[];
    } | null;
  };
  readonly track: readonly AtlasTrackPoint[];
  readonly places: readonly AtlasTownPlace[];
  readonly prevTown: {
    readonly slug: string;
    readonly name: string;
    readonly routeKm: number;
  } | null;
  readonly nextTown: {
    readonly slug: string;
    readonly name: string;
    readonly routeKm: number;
  } | null;
}

export interface AtlasMapMarker {
  readonly lat: number;
  readonly lon: number;
  readonly label: string;
  readonly kind: 'start' | 'summit' | 'town' | 'grocery' | 'lodging' | 'campground' | 'bike_shop' | 'water' | 'other';
}

export function formatDurationCompact(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationHoursMinutes(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatFileSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}
