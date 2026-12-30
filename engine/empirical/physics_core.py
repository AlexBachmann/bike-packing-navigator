"""Exact Python mirror of src/app/data/math/physics-constants.ts and CyclingPhysicsEngine."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Optional

import numpy as np

G = 9.80665
ETA = 0.96
DEFAULT_CDA = 0.48
DEFAULT_RHO = 1.08
SEA_LEVEL_RHO = 1.225
ATMOSPHERIC_SCALE_HEIGHT_M = 8500.0
WET_MUD_CRR_MULTIPLIER = 2.2
SINGLETRACK_CRR_PENALTY = 0.005
DEFAULT_SURFACE_CRR = 0.0110
DEFAULT_TRACKTYPE_MULTIPLIER = 1.12
EARTH_RADIUS_M = 6371000.0

SURFACE_CRR_MAP = {
    "asphalt": 0.0055,
    "paved": 0.0055,
    "concrete": 0.0055,
    "compacted": 0.0095,
    "fine_gravel": 0.0095,
    "gravel": 0.0110,
    "unpaved": 0.0110,
    "dirt": 0.0150,
    "ground": 0.0150,
    "earth": 0.0150,
    "rock": 0.0320,
    "scree": 0.0320,
    "sand": 0.0600,
}

TRACKTYPE_MULTIPLIERS = {
    "grade1": 1.00,
    "grade2": 1.12,
    "grade3": 1.30,
    "grade4": 1.55,
    "grade5": 1.95,
}


def barometric_air_density(elevation_meters: float) -> float:
    safe_ele = max(0.0, elevation_meters) if math.isfinite(elevation_meters) else 0.0
    return SEA_LEVEL_RHO * math.exp(-safe_ele / ATMOSPHERIC_SCALE_HEIGHT_M)


def compute_surface_crr(surface: str, tracktype: str, road_class: str) -> float:
    s = (surface or "").lower()
    base_crr = SURFACE_CRR_MAP.get(s, DEFAULT_SURFACE_CRR)
    tt = (tracktype or "").lower()
    tt_mult = TRACKTYPE_MULTIPLIERS.get(tt, DEFAULT_TRACKTYPE_MULTIPLIER)
    crr = base_crr * tt_mult
    hw = (road_class or "").lower()
    if hw in ("path", "footway", "bridleway"):
        crr += SINGLETRACK_CRR_PENALTY
    return round(crr, 4)


def get_max_safe_descent_speed(crr: float) -> float:
    if crr <= 0.008:
        return 62.0
    if crr <= 0.016:
        return 45.0
    if crr <= 0.024:
        return 38.0
    if crr <= 0.035:
        return 28.0
    return 22.0


def power_needed_for_speed(
    target_kmh: float,
    grade: float,
    crr: float,
    mass_kg: float = 90.0,
    cda: float = DEFAULT_CDA,
    rho: Optional[float] = None,
    eta: float = ETA,
    headwind_ms: float = 0.0,
    elevation_meters: Optional[float] = None,
) -> float:
    if rho is not None and math.isfinite(rho):
        eff_rho = rho
    elif elevation_meters is not None and math.isfinite(elevation_meters):
        eff_rho = barometric_air_density(elevation_meters)
    else:
        eff_rho = DEFAULT_RHO

    v = max(0.1, target_kmh / 3.6)
    v_rel = v + (headwind_ms if math.isfinite(headwind_ms) else 0.0)
    theta = math.atan(grade)
    a = 0.5 * eff_rho * cda
    b = mass_kg * G * (math.sin(theta) + crr * math.cos(theta))
    p_wheel = a * v_rel * abs(v_rel) * v + b * v
    return max(0.0, p_wheel / eta)


def solve_riding_speed(
    power_watts: float,
    grade: float,
    crr: float,
    mass_kg: float = 90.0,
    cda: float = DEFAULT_CDA,
    rho: Optional[float] = None,
    eta: float = ETA,
    headwind_ms: float = 0.0,
    elevation_meters: Optional[float] = None,
    cap_descent: bool = True,
) -> float:
    if rho is not None and math.isfinite(rho):
        eff_rho = rho
    elif elevation_meters is not None and math.isfinite(elevation_meters):
        eff_rho = barometric_air_density(elevation_meters)
    else:
        eff_rho = DEFAULT_RHO

    theta = math.atan(grade)
    a = 0.5 * eff_rho * cda
    b = mass_kg * G * (math.sin(theta) + crr * math.cos(theta))
    p_wheel = max(0.0, power_watts * eta)
    w = headwind_ms if math.isfinite(headwind_ms) else 0.0

    def residual(v: float) -> float:
        v_rel = v + w
        return a * v_rel * abs(v_rel) * v + b * v - p_wheel

    if w == 0.0 and b < 0.0 and p_wheel <= 0.0:
        v_term = math.sqrt(abs(b) / a)
        spd = v_term * 3.6
        return min(get_max_safe_descent_speed(crr), spd) if cap_descent else spd

    lo = 0.05
    hi = max(12.0, abs(w) + 20.0)
    guard = 0
    while residual(hi) < 0.0 and hi < 120.0 and guard < 12:
        hi *= 1.6
        guard += 1

    if residual(lo) >= 0.0:
        v = lo
    elif residual(hi) <= 0.0:
        v = hi
    else:
        for _ in range(36):
            mid = 0.5 * (lo + hi)
            if residual(mid) < 0.0:
                lo = mid
            else:
                hi = mid
            if hi - lo < 1e-4:
                break
        v = 0.5 * (lo + hi)

    spd = max(0.1, v * 3.6)
    if cap_descent and grade < 0.0:
        spd = min(get_max_safe_descent_speed(crr), spd)
    return spd


def solve_empirical_crr(
    power_watts: float,
    grade: float,
    target_kmh: float,
    mass_kg: float = 90.0,
    elevation_meters: float = 1500.0,
    crr_min: float = 0.004,
    crr_max: float = 0.25,
) -> float:
    """Solve for effective Crr so predicted speed at `power_watts` matches `target_kmh`."""
    target_v = max(0.1, target_kmh / 3.6)
    rho = barometric_air_density(elevation_meters)
    theta = math.atan(grade)
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)
    aero = 0.5 * rho * DEFAULT_CDA * (target_v ** 3)
    p_wheel = max(0.0, power_watts * ETA)
    # p_wheel = aero + m*g*(sin_t + crr*cos_t)*v  => direct closed-form inversion!
    denom = mass_kg * G * target_v * cos_t
    if denom <= 1e-9:
        return crr_max
    crr = ((p_wheel - aero) / (mass_kg * G * target_v) - sin_t) / cos_t
    if not math.isfinite(crr):
        return crr_max
    return max(crr_min, min(crr_max, crr))


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rlat1 = math.radians(lat1)
    rlat2 = math.radians(lat2)
    dlat = rlat2 - rlat1
    dlon = math.radians(lon2 - lon1)
    sin_dlat = math.sin(0.5 * dlat)
    sin_dlon = math.sin(0.5 * dlon)
    h = sin_dlat * sin_dlat + math.cos(rlat1) * math.cos(rlat2) * sin_dlon * sin_dlon
    return 2.0 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def haversine_m_vec(
    lat1: np.ndarray, lon1: np.ndarray, lat2: np.ndarray, lon2: np.ndarray
) -> np.ndarray:
    rlat1 = np.radians(lat1)
    rlat2 = np.radians(lat2)
    dlat = rlat2 - rlat1
    dlon = np.radians(lon2 - lon1)
    a = np.sin(0.5 * dlat) ** 2 + np.cos(rlat1) * np.cos(rlat2) * np.sin(0.5 * dlon) ** 2
    return 2.0 * EARTH_RADIUS_M * np.arcsin(np.minimum(1.0, np.sqrt(a)))


def solar_elevation_deg(lat: float, lon: float, dt_utc: datetime) -> float:
    """Analytical NOAA solar elevation angle in degrees."""
    if dt_utc.tzinfo is not None:
        dt_u = dt_utc.astimezone(timezone.utc)
    else:
        dt_u = dt_utc.replace(tzinfo=timezone.utc)

    doy = dt_u.timetuple().tm_yday
    hour = dt_u.hour + dt_u.minute / 60.0 + dt_u.second / 3600.0
    gamma = 2.0 * math.pi / 365.0 * (doy - 1 + (hour - 12.0) / 24.0)

    eqtime = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2.0 * gamma)
        - 0.040849 * math.sin(2.0 * gamma)
    )
    decl = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2.0 * gamma)
        + 0.000907 * math.sin(2.0 * gamma)
        - 0.002697 * math.cos(3.0 * gamma)
        + 0.00148 * math.sin(3.0 * gamma)
    )
    tst = hour * 60.0 + eqtime + 4.0 * lon
    ha = math.radians(tst / 4.0 - 180.0)
    lat_r = math.radians(lat)
    cos_zen = math.sin(lat_r) * math.sin(decl) + math.cos(lat_r) * math.cos(decl) * math.cos(ha)
    cos_zen = max(-1.0, min(1.0, cos_zen))
    return 90.0 - math.degrees(math.acos(cos_zen))
