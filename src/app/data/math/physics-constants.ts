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
  compacted: 0.0095,
  fine_gravel: 0.0095,
  gravel: 0.0110,
  unpaved: 0.0110,
  dirt: 0.0150,
  ground: 0.0150,
  earth: 0.0150,
  rock: 0.0320,
  scree: 0.0320,
  sand: 0.0600
};

export const TRACKTYPE_MULTIPLIERS: Readonly<Record<string, number>> = {
  grade1: 1.00,
  grade2: 1.12,
  grade3: 1.30,
  grade4: 1.55,
  grade5: 1.95
};

export const DEFAULT_SURFACE_CRR = 0.0110;
export const DEFAULT_TRACKTYPE_MULTIPLIER = 1.12;
export const SINGLETRACK_CRR_PENALTY = 0.005;

export const MUD_SUSCEPTIBLE_SURFACES = new Set([
  'dirt',
  'ground',
  'earth',
  'clay',
  'mud',
  'grass',
  'unpaved'
]);

/** Returns true when a surface loses firmness in rain or saturated soil. */
export function isMudSusceptibleSurface(surface: string): boolean {
  return MUD_SUSCEPTIBLE_SURFACES.has((surface || '').toLowerCase());
}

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

/**
 * Models 48-hour mud dry-out lag by decaying recent rainfall exponentially with temperature-dependent
 * drying time constant (14h warm >=24°C, 20h temperate, 30h cool <=8°C).
 * Returns effective soil moisture in [0..0.48], never lowering an existing sensor/model reading.
 */
export function computeEffectiveMudSoilMoisture(
  _currentRainMmH: number,
  currentSoilMoisture: number | undefined,
  pastPrecip: ReadonlyArray<{ hoursAgo: number; rainMm: number }>,
  tempC?: number
): number {
  const baseMoisture =
    currentSoilMoisture !== undefined && Number.isFinite(currentSoilMoisture)
      ? Math.max(0, currentSoilMoisture)
      : 0;

  if (!pastPrecip.length) {
    return baseMoisture;
  }

  const tauHours =
    tempC !== undefined && Number.isFinite(tempC)
      ? tempC >= 24
        ? 14
        : tempC <= 8
          ? 30
          : 20
      : 20;

  let decayedRainMm = 0;
  for (const p of pastPrecip) {
    if (!Number.isFinite(p.rainMm) || p.rainMm <= 0) continue;
    if (!Number.isFinite(p.hoursAgo) || p.hoursAgo < 0 || p.hoursAgo > 48) continue;
    decayedRainMm += p.rainMm * Math.exp(-p.hoursAgo / tauHours);
  }

  if (decayedRainMm >= 2.0) {
    const syntheticMoisture = Math.min(0.48, 0.22 + 0.032 * decayedRainMm);
    return Math.round(Math.max(baseMoisture, syntheticMoisture) * 1000) / 1000;
  }
  return baseMoisture;
}

/**
 * Applies wet/muddy rolling-resistance penalty when rain >= 0.8 mm/h or soil moisture >= 0.35.
 * Ramps smoothly across soil moisture 0.30..0.35 when dry so trails transition gradually out of mud.
 */
export function computeWetAdjustedCrr(
  baseCrr: number,
  surface: string,
  rainMmH = 0,
  soilMoisture = 0
): number {
  const wetFactor =
    (Number.isFinite(rainMmH) && rainMmH >= 0.8) ||
    (Number.isFinite(soilMoisture) && soilMoisture >= 0.35)
      ? 1.0
      : Number.isFinite(soilMoisture) && soilMoisture > 0.30
        ? (soilMoisture - 0.30) / 0.05
        : 0.0;

  if (wetFactor > 0 && isMudSusceptibleSurface(surface)) {
    const wetMult = 1 + (WET_MUD_CRR_MULTIPLIER - 1) * wetFactor;
    return Math.round(baseCrr * wetMult * 10000) / 10000;
  }
  return baseCrr;
}

/** Computes wet-adjusted Crr using empirical per-segment mud vulnerability when available. */
export function computeEmpiricalWetCrr(
  baseEmpCrr: number,
  surface: string,
  weatherVulnerability: number,
  rainMmH = 0,
  soilMoisture = 0
): number {
  const wetFactor =
    (Number.isFinite(rainMmH) && rainMmH >= 0.8) ||
    (Number.isFinite(soilMoisture) && soilMoisture >= 0.35)
      ? 1.0
      : Number.isFinite(soilMoisture) && soilMoisture > 0.30
        ? (soilMoisture - 0.30) / 0.05
        : 0.0;

  if (wetFactor > 0 && (isMudSusceptibleSurface(surface) || weatherVulnerability >= 0.25)) {
    const scale = Math.max(0.25, Math.min(1.5, weatherVulnerability > 0 ? weatherVulnerability * 2.0 : 1.0));
    const wetMult = 1 + (WET_MUD_CRR_MULTIPLIER - 1) * scale * wetFactor;
    return Math.round(baseEmpCrr * wetMult * 10000) / 10000;
  }
  return baseEmpCrr;
}

/** Computes sustainable power multiplier after heat-stress derating above 28 C (-2% per C, floor 0.70x). */
export function computeHeatDeratingMultiplier(apparentTempC?: number): number {
  if (apparentTempC === undefined || !Number.isFinite(apparentTempC) || apparentTempC <= 28) {
    return 1.0;
  }
  return Math.max(0.70, 1 - (apparentTempC - 28) * 0.02);
}

/** Computes rider power (W) required to maintain `targetKmh` under grade, surface Crr, mass, and wind. */
export function computePowerNeededForSpeed(
  targetKmh: number,
  grade: number,
  crr: number,
  massKg: number,
  cda: number = DEFAULT_CDA,
  rho?: number,
  eta: number = ETA,
  headwindMs: number = 0,
  elevationMeters?: number
): number {
  const effectiveRho =
    rho !== undefined && Number.isFinite(rho)
      ? rho
      : elevationMeters !== undefined && Number.isFinite(elevationMeters)
        ? barometricAirDensity(elevationMeters)
        : DEFAULT_RHO;

  const v = Math.max(0.1, targetKmh / 3.6);
  const vRel = v + (Number.isFinite(headwindMs) ? headwindMs : 0);
  const theta = Math.atan(grade);
  const a = 0.5 * effectiveRho * cda;
  const b = massKg * G * (Math.sin(theta) + crr * Math.cos(theta));
  const pWheel = a * vRel * Math.abs(vRel) * v + b * v;
  const pRider = pWheel / eta;
  return Math.max(0, Math.round(pRider * 10) / 10);
}
