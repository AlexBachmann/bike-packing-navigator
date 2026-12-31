export type WeightUnit = 'kg' | 'lbs';
export type DistanceUnit = 'miles' | 'km';
export type PaceMode = 'power' | 'smart' | 'speed';
export type SmartPowerWindowMinutes = 30 | 60;
export type MapStyle = 'dark' | 'topo';

/** Returns true when ETA and calorie calculations use cycling power physics (`power` or `smart`). */
export function isPhysicsPaceMode(mode: PaceMode | string | null | undefined): boolean {
  return mode === 'power' || mode === 'smart';
}

/** Parses persisted PaceMode strings with safe fallback. */
export function parsePaceMode(raw: unknown): PaceMode | null {
  return raw === 'power' || raw === 'smart' || raw === 'speed' ? raw : null;
}

/** Cycles the top-bar pacing mode pill: Fixed Power -> Smart Power -> Constant Speed. */
export function nextPaceMode(current: PaceMode): PaceMode {
  if (current === 'power') return 'smart';
  if (current === 'smart') return 'speed';
  return 'power';
}
export type MapRendererMode = 'auto' | 'raster';
export type NavigationTab = 'ride' | 'waypoints' | 'profile' | 'map' | 'resupply' | 'settings';
export type RiderSex = 'male' | 'female';
export type IngredientUnitSystem = 'metric' | 'imperial';

/** Rider-specific aerodynamic, descending, and hike-a-bike multipliers learned via closed-loop EMA. */
export interface PersonalCalibrationProfile {
  cdaM2: number;
  descentSkillFactor: number;
  hikeSpeedFactor: number;
  cdaSamples: number;
  descentSamples: number;
  hikeSamples: number;
  updatedAtMs: number | null;
}

export const DEFAULT_PERSONAL_CALIBRATION: Readonly<PersonalCalibrationProfile> = {
  cdaM2: 0.48,
  descentSkillFactor: 1.0,
  hikeSpeedFactor: 1.0,
  cdaSamples: 0,
  descentSamples: 0,
  hikeSamples: 0,
  updatedAtMs: null
};

/**
 * Gracefully normalizes legacy navigation tab preferences (migrates 'jump' to 'resupply').
 */
export function migrateNavigationTab(tab: string | null | undefined): NavigationTab {
  if (tab === 'ride') {
    return 'ride';
  }
  if (tab === 'jump' || tab === 'resupply') {
    return 'resupply';
  }
  if (tab === 'waypoints' || tab === 'profile' || tab === 'map' || tab === 'settings') {
    return tab;
  }
  return 'waypoints';
}

export interface UserSettings {
  riderWeight: number | null;          // Weight in selected weight unit
  bikeWeight: number | null;           // Bike dry weight (without water, without food)
  waterCapacityLiters: number | null;  // Carrying capacity in liters
  weightUnit: WeightUnit;
  distanceUnit: DistanceUnit;
  avgSpeedMph: number;
  riderPowerWatts: number;             // Manual/fallback baseline pedaling power in watts
  paceMode?: PaceMode;                 // 'power' (fixed), 'smart' (24h/30-60m adaptive), or 'speed'
  smartPowerWindowMinutes?: SmartPowerWindowMinutes; // Lookback window for smart power (30 or 60 min)
  climbSurgePercent?: number;          // Climb surge % for steep climbs (default 10%)
  climbSurgeDurationMinutes?: number;  // Max climb surge duration in minutes (default 10 min)
  hikeBikeThresholdKmh?: number;       // Speed threshold to switch to hike-a-bike (default 6 km/h)
  hikeBikeBaseSpeedKmh?: number;       // Flat hike-a-bike base speed (default 4 km/h)
  mapStyle?: MapStyle;                 // Persisted map layer style ('dark' | 'topo')
  mapZoomLevel?: number;               // Persisted map zoom level
  activeTab?: NavigationTab;           // Persisted navigation tab
  selectedRouteKey?: string | null;    // Persisted selected route ID (null = welcome screen)
  currentLocationMile?: number;        // Persisted rider location (in miles along active route)
  routeLocations?: Record<string, number>; // Persisted location per route ID
  keepScreenAwake?: boolean;           // Persisted screen wake lock toggle (default true)
  anonymousTelemetryEnabled?: boolean; // Anonymous telemetry toggle (default true)
  mapRenderer?: MapRendererMode;       // Persisted map renderer toggle ('auto' | 'raster')
  riderHeightCm?: number | null;       // Rider height in cm for personalized BMR
  riderAgeYears?: number | null;       // Rider age in years for personalized BMR
  riderSex?: RiderSex;                 // Biological sex constant for Mifflin-St Jeor BMR
  audioMuted?: boolean;                // Global mute toggle for cockpit audio alerts
  audioVolume?: number;                // 0.0 - 1.0 volume multiplier
  audioTurnChimesEnabled?: boolean;    // Upcoming turn audio chime toggle
  audioProximityChimesEnabled?: boolean; // Proximity water/town audio chime toggle
  nightHudMode?: 'auto' | 'on' | 'off'; // Cockpit night palette mode
  batterySaverGps?: boolean;           // Adaptive GPS polling when stopped
  persistedCategories?: string[];      // Persisted waypoint category filter keys
  persistedMapPoiFilter?: string;      // Persisted 2D map POI filter key
  packWeightFeedbackEnabled?: boolean; // Feed packed food weight into cycling mass
  dietaryFilters?: string[];           // Active dietary tag filters in resupply planner
  ingredientUnitSystem?: IngredientUnitSystem; // Display system for grocery quantities
  paceCalibrationFactor?: number;      // Optional EMA actual/predicted speed ratio
  useEmpiricalCalibration?: boolean;   // Toggle historical telemetry physics calibration
  personalCalibrationEnabled?: boolean; // Toggle closed-loop personal CdA/descent/HAB learning
  personalCalibration?: PersonalCalibrationProfile;
  fatigueDriftEnabled?: boolean;       // Opt-in multi-day & intra-day power fatigue drift
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  riderWeight: null,
  bikeWeight: null,
  waterCapacityLiters: null,
  weightUnit: 'kg',
  distanceUnit: 'miles',
  avgSpeedMph: 10.5,
  riderPowerWatts: 100,
  paceMode: 'power',
  smartPowerWindowMinutes: 60,
  climbSurgePercent: 10,
  climbSurgeDurationMinutes: 10,
  hikeBikeThresholdKmh: 6.0,
  hikeBikeBaseSpeedKmh: 4.0,
  mapStyle: 'dark',
  mapZoomLevel: 8,
  activeTab: 'waypoints',
  selectedRouteKey: null,
  currentLocationMile: 0,
  routeLocations: {},
  keepScreenAwake: true,
  anonymousTelemetryEnabled: true,
  mapRenderer: 'auto',
  useEmpiricalCalibration: true,
  personalCalibrationEnabled: true,
  fatigueDriftEnabled: false
};
