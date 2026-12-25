/**
 * Canonical cycling physics constants and lookup tables.
 * Shared semantics with `engine/zwift.py`.
 * Pure, framework-free, SSR-safe.
 */

export const G = 9.80665;
export const ETA = 0.96;              // 96% drivetrain efficiency
export const DEFAULT_CDA = 0.48;      // Frontal drag area for loaded bikepacking setup (m^2)
export const DEFAULT_RHO = 1.08;      // Nominal alpine air density (~2,000 m, kg/m^3)
export const SEA_LEVEL_RHO = 1.225;   // Standard sea-level air density (kg/m^3)
export const ATMOSPHERIC_SCALE_HEIGHT_M = 8500;
export const STEP_METERS = 50;        // 50 m microsegment step
export const WET_MUD_CRR_MULTIPLIER = 2.2;

export const SURFACE_CRR_MAP: Readonly<Record<string, number>> = {
  asphalt: 0.0055,
  paved: 0.0055,
  concrete: 0.0055,
  compacted: 0.0100,
  fine_gravel: 0.0100,
  gravel: 0.0160,
  unpaved: 0.0160,
  dirt: 0.0220,
  ground: 0.0220,
  earth: 0.0220,
  rock: 0.0380,
  scree: 0.0380,
  sand: 0.0600
};

export const TRACKTYPE_MULTIPLIERS: Readonly<Record<string, number>> = {
  grade1: 1.00,
  grade2: 1.15,
  grade3: 1.40,
  grade4: 1.80,
  grade5: 2.30
};

export const DEFAULT_SURFACE_CRR = 0.0160;
export const DEFAULT_TRACKTYPE_MULTIPLIER = 1.15;
export const SINGLETRACK_CRR_PENALTY = 0.005;

/**
 * Computes barometric air density in kg/m^3 at a given elevation (meters above sea level).
 * Matches `engine/zwift.py`: rho(h) = 1.225 * exp(-max(0, h) / 8500).
 */
export function barometricAirDensity(elevationMeters: number): number {
  const safeEle = Number.isFinite(elevationMeters) ? Math.max(0, elevationMeters) : 0;
  return SEA_LEVEL_RHO * Math.exp(-safeEle / ATMOSPHERIC_SCALE_HEIGHT_M);
}

/**
 * Computes rolling resistance coefficient (Crr) from OSM surface, tracktype, and road class.
 */
export function computeSurfaceCrr(
  surface: string,
  tracktype: string,
  roadClass: string
): number {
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
