"""Empirical physics decomposition: baseline watts, grade effort, segment Crr, fatigue, altitude, night."""

from __future__ import annotations

import bisect
import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .physics_core import (
    barometric_air_density,
    compute_surface_crr,
    power_needed_for_speed,
    solve_empirical_crr,
    solve_riding_speed,
)
from .segmentation import MovingInterval

REFERENCE_MASS_KG = 90.0
GRADE_BUCKETS = [-10.0, -7.0, -5.0, -3.0, -1.5, 0.0, 1.5, 3.0, 5.0, 7.0, 9.0, 12.0, 15.0]
ALTITUDE_BUCKETS = [1000, 1500, 2000, 2500, 3000, 3500]


@dataclass
class RouteBin:
    index: int
    start_km: float
    end_km: float
    start_ele_m: float
    end_ele_m: float
    avg_ele_m: float
    grade_sb: float
    road_class: str
    surface: str
    tracktype: str
    osm_crr: float


def _interp_ele(cum_km: np.ndarray, eles: np.ndarray, km: float) -> float:
    if len(cum_km) == 0:
        return 0.0
    if km <= cum_km[0]:
        return float(eles[0])
    if km >= cum_km[-1]:
        return float(eles[-1])
    i = int(np.searchsorted(cum_km, km, side="right")) - 1
    i = max(0, min(len(cum_km) - 2, i))
    dk = float(cum_km[i + 1] - cum_km[i])
    if dk <= 1e-6:
        return float(eles[i])
    t = (km - float(cum_km[i])) / dk
    return float(eles[i] + t * (eles[i + 1] - eles[i]))


def _lookup_surface(surfaces: Sequence[Sequence], starts: List[float], km: float) -> Tuple[str, str, str]:
    if not surfaces:
        return "unclassified", "gravel", "grade2"
    idx = bisect.bisect_right(starts, km) - 1
    idx = max(0, min(len(surfaces) - 1, idx))
    row = surfaces[idx]
    return str(row[2]), str(row[3]), str(row[4])


def build_route_bins(
    track_points: Sequence[Sequence[float]],
    surfaces: Sequence[Sequence],
    bin_size_km: float = 1.0,
) -> List[RouteBin]:
    arr = np.asarray(track_points, dtype=np.float64)
    cum_km = arr[:, 3]
    eles = arr[:, 2]
    total_km = float(cum_km[-1])
    n_bins = max(1, int(math.ceil(total_km / bin_size_km)))

    surf_sorted = sorted(surfaces, key=lambda r: float(r[0])) if surfaces else []
    surf_starts = [float(r[0]) for r in surf_sorted]

    bins: List[RouteBin] = []
    for k in range(n_bins):
        s0 = k * bin_size_km
        s1 = min(total_km, (k + 1) * bin_size_km)
        if s1 <= s0 + 1e-4:
            continue
        e0 = _interp_ele(cum_km, eles, s0)
        e1 = _interp_ele(cum_km, eles, s1)
        length_m = max(1.0, (s1 - s0) * 1000.0)
        grade_sb = (e1 - e0) / length_m
        hw, surf, tt = _lookup_surface(surf_sorted, surf_starts, 0.5 * (s0 + s1))
        osm_crr = compute_surface_crr(surf, tt, hw)
        bins.append(
            RouteBin(
                index=k,
                start_km=round(s0, 3),
                end_km=round(s1, 3),
                start_ele_m=e0,
                end_ele_m=e1,
                avg_ele_m=0.5 * (e0 + e1),
                grade_sb=grade_sb,
                road_class=hw,
                surface=surf,
                tracktype=tt,
                osm_crr=osm_crr,
            )
        )
    return bins


def _weighted_median(values: List[float], weights: List[float]) -> float:
    if not values:
        return 0.0
    v = np.asarray(values, dtype=np.float64)
    w = np.asarray(weights, dtype=np.float64)
    order = np.argsort(v)
    v = v[order]
    w = w[order]
    cdf = np.cumsum(w)
    half = 0.5 * cdf[-1]
    idx = int(np.searchsorted(cdf, half))
    idx = min(idx, len(v) - 1)
    return float(v[idx])


def _nearest_grade_bucket(grade_pct: float) -> float:
    return min(GRADE_BUCKETS, key=lambda b: abs(b - grade_pct))


def _interp_effort(curve: Dict[float, float], grade_pct: float) -> float:
    xs = sorted(curve.keys())
    if grade_pct <= xs[0]:
        return curve[xs[0]]
    if grade_pct >= xs[-1]:
        return curve[xs[-1]]
    i = bisect.bisect_right(xs, grade_pct) - 1
    x0, x1 = xs[i], xs[i + 1]
    t = (grade_pct - x0) / (x1 - x0)
    return curve[x0] + t * (curve[x1] - curve[x0])


def fit_empirical_physics(
    bins: List[RouteBin],
    all_intervals: Sequence[MovingInterval],
    bin_size_km: float = 1.0,
    years_covered: Tuple[int, int] = (2016, 2026),
    fitness_anchors: Optional[List[Dict[str, Any]]] = None,
    rider_finish_days: Optional[Dict[str, float]] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any], Dict[str, float], float]:
    """Fit global physics curves and per-1km empirical segment profiles.

    Returns (physics_model_dict, segments_file_dict, rider_p_base_map, fast_p_base_threshold).
    """
    n_bins = len(bins)
    if n_bins == 0 or not all_intervals:
        return (
            {
                "version": 1,
                "sampleRiders": 0,
                "yearsCovered": list(years_covered),
                "effortByGrade": [],
                "fatigueByDay": [],
                "altitudeFactor": [],
                "nightMultiplier": {"paved": 0.96, "gravel": 0.92, "roughSingletrack": 0.85, "steepDescent": 0.80},
            },
            {"binSizeKm": bin_size_km, "segments": []},
            {},
            150.0,
        )

    # 1. Estimate per-rider baseline power P_base(r) on flat, smooth reference intervals
    rider_strict_p: Dict[str, List[float]] = defaultdict(list)
    rider_loose_p: Dict[str, List[float]] = defaultdict(list)
    rider_all_p: Dict[str, List[float]] = defaultdict(list)

    for iv in all_intervals:
        k = int(iv.mid_s_km / bin_size_km)
        if k < 0 or k >= n_bins:
            continue
        b = bins[k]
        g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
        p_obs = power_needed_for_speed(
            iv.speed_kmh, g, b.osm_crr, REFERENCE_MASS_KG, elevation_meters=b.avg_ele_m
        )
        if p_obs <= 0.0:
            continue
        if abs(g) <= 0.015 and b.osm_crr <= 0.012:
            if iv.day_num <= 5:
                rider_strict_p[iv.rider_slug].append(p_obs)
            rider_loose_p[iv.rider_slug].append(p_obs)
        elif abs(g) <= 0.025 and b.osm_crr <= 0.020:
            rider_loose_p[iv.rider_slug].append(p_obs)
        if abs(g) <= 0.03:
            rider_all_p[iv.rider_slug].append(p_obs)

    rider_p_base: Dict[str, float] = {}
    all_keys = set(rider_strict_p) | set(rider_loose_p) | set(rider_all_p)
    for rkey in all_keys:
        if len(rider_strict_p[rkey]) >= 5:
            p_val = float(np.median(rider_strict_p[rkey]))
        elif len(rider_loose_p[rkey]) >= 5:
            p_val = float(np.median(rider_loose_p[rkey]))
        elif rider_all_p[rkey]:
            p_val = float(np.median(rider_all_p[rkey]))
        else:
            continue
        rider_p_base[rkey] = max(45.0, min(340.0, p_val))

    if not rider_p_base:
        fast_thresh = 150.0
    else:
        fast_thresh = float(np.percentile(list(rider_p_base.values()), 75))

    # Optional FTP anchor calibration
    ftp_calibration = None
    if fitness_anchors and rider_finish_days:
        ratios_by_days: List[Tuple[float, float]] = []
        for anc in fitness_anchors:
            slug = anc.get("slug")
            ftp = anc.get("ftp_watts")
            if slug and ftp and ftp > 50 and slug in rider_p_base and slug in rider_finish_days:
                ratios_by_days.append((rider_finish_days[slug], rider_p_base[slug] / float(ftp)))
        if ratios_by_days:
            ftp_calibration = {
                "anchorCount": len(ratios_by_days),
                "sustainableFractionByTargetDays": [
                    {"targetDays": round(d, 1), "ftpFraction": round(f, 3)}
                    for d, f in sorted(ratios_by_days)
                ],
            }

    # 2. Fit effort-by-grade curve on clean firm segments (day <= 5, osm_crr <= 0.015)
    grade_ratios: Dict[float, List[float]] = defaultdict(list)
    for iv in all_intervals:
        if iv.day_num > 5 or iv.dt_sec > 1200.0 or iv.is_night:
            continue
        p_base = rider_p_base.get(iv.rider_slug)
        if not p_base:
            continue
        k = int(iv.mid_s_km / bin_size_km)
        if k < 0 or k >= n_bins:
            continue
        b = bins[k]
        if b.osm_crr > 0.015:
            continue
        g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
        g_pct = g * 100.0
        if g_pct < -12.0 or g_pct > 18.0:
            continue
        p_obs = power_needed_for_speed(
            iv.speed_kmh, g, b.osm_crr, REFERENCE_MASS_KG, elevation_meters=b.avg_ele_m
        )
        ratio = p_obs / p_base
        if 0.0 <= ratio <= 3.0:
            grade_ratios[_nearest_grade_bucket(g_pct)].append(ratio)

    # Fallback: if firm segments are sparse at steep grades, relax osm_crr for |grade| >= 5%
    for bkt in GRADE_BUCKETS:
        if len(grade_ratios[bkt]) < 20 and abs(bkt) >= 5.0:
            for iv in all_intervals:
                if iv.day_num > 5 or iv.dt_sec > 1500.0 or iv.is_night:
                    continue
                p_base = rider_p_base.get(iv.rider_slug)
                if not p_base:
                    continue
                k = int(iv.mid_s_km / bin_size_km)
                if k < 0 or k >= n_bins:
                    continue
                b = bins[k]
                if b.osm_crr > 0.030:
                    continue
                g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
                g_pct = g * 100.0
                if _nearest_grade_bucket(g_pct) != bkt:
                    continue
                p_obs = power_needed_for_speed(
                    iv.speed_kmh, g, b.osm_crr, REFERENCE_MASS_KG, elevation_meters=b.avg_ele_m
                )
                ratio = p_obs / p_base
                if 0.0 <= ratio <= 3.0:
                    grade_ratios[bkt].append(ratio)

    zero_ref = float(np.median(grade_ratios[0.0])) if grade_ratios[0.0] else 1.0
    if zero_ref <= 0.1:
        zero_ref = 1.0

    effort_curve_map: Dict[float, float] = {}
    effort_by_grade: List[Dict[str, Any]] = []
    for bkt in GRADE_BUCKETS:
        vals = grade_ratios[bkt]
        if vals:
            mult = max(0.10, min(1.45, float(np.median(vals)) / zero_ref))
        elif bkt < 0:
            mult = 0.50
        elif bkt == 0:
            mult = 1.00
        else:
            mult = 1.10
        effort_curve_map[bkt] = mult
        effort_by_grade.append(
            {
                "gradePct": bkt,
                "powerMultiplier": round(mult, 3),
                "sampleCount": len(vals),
            }
        )

    # 3. Single pass allocation into 1 km canonical bins + residual collection
    bin_speed_ratios: List[List[float]] = [[] for _ in range(n_bins)]
    bin_weights: List[List[float]] = [[] for _ in range(n_bins)]
    bin_speeds_all: List[List[float]] = [[] for _ in range(n_bins)]
    bin_speeds_fast: List[List[float]] = [[] for _ in range(n_bins)]
    bin_crr_obs: List[List[float]] = [[] for _ in range(n_bins)]
    bin_crr_w: List[List[float]] = [[] for _ in range(n_bins)]
    bin_year_speeds: List[Dict[int, List[float]]] = [defaultdict(list) for _ in range(n_bins)]
    bin_sb_ratios: List[List[float]] = [[] for _ in range(n_bins)]
    bin_nb_ratios: List[List[float]] = [[] for _ in range(n_bins)]
    bin_desc_speeds: List[List[float]] = [[] for _ in range(n_bins)]

    fatigue_ratios: Dict[int, List[float]] = defaultdict(list)
    alt_fresh: Dict[int, List[float]] = defaultdict(list)
    alt_accl: Dict[int, List[float]] = defaultdict(list)
    night_day_buckets: Dict[str, List[float]] = defaultdict(list)
    night_dark_buckets: Dict[str, List[float]] = defaultdict(list)

    for iv in all_intervals:
        p_base = rider_p_base.get(iv.rider_slug)
        if not p_base:
            continue
        is_fast = p_base >= fast_thresh
        k_lo = int(min(iv.start_s_km, iv.end_s_km) / bin_size_km)
        k_hi = int(max(iv.start_s_km, iv.end_s_km) / bin_size_km)
        k_lo = max(0, min(n_bins - 1, k_lo))
        k_hi = max(0, min(n_bins - 1, k_hi))
        span = k_hi - k_lo + 1
        if span > 8:
            continue
        w = 1.0 / span

        mid_k = int(iv.mid_s_km / bin_size_km)
        mid_k = max(0, min(n_bins - 1, mid_k))
        b_mid = bins[mid_k]
        g_mid = b_mid.grade_sb if iv.direction == "SB" else -b_mid.grade_sb
        eff_mult = _interp_effort(effort_curve_map, g_mid * 100.0)
        p_eff = max(20.0, p_base * eff_mult)
        v_pred = solve_riding_speed(
            p_eff, g_mid, b_mid.osm_crr, REFERENCE_MASS_KG, elevation_meters=b_mid.avg_ele_m
        )
        v_ratio = max(0.10, min(3.50, iv.speed_kmh / max(0.5, v_pred)))

        # Residual tracking for fatigue, altitude, night
        if 1 <= iv.day_num <= 25:
            fatigue_ratios[iv.day_num].append(v_ratio)

        alt_bkt = min(ALTITUDE_BUCKETS, key=lambda a: abs(a - b_mid.avg_ele_m))
        if g_mid >= 0.01:
            if iv.day_num <= 7:
                alt_fresh[alt_bkt].append(v_ratio)
            else:
                alt_accl[alt_bkt].append(v_ratio)

        if g_mid <= -0.04:
            t_cls = "steepDescent"
        elif b_mid.osm_crr <= 0.010:
            t_cls = "paved"
        elif b_mid.osm_crr <= 0.025:
            t_cls = "gravel"
        else:
            t_cls = "roughSingletrack"
        if iv.is_night:
            night_dark_buckets[t_cls].append(v_ratio)
        else:
            night_day_buckets[t_cls].append(v_ratio)

        # Allocate into traversed canonical bins
        for k in range(k_lo, k_hi + 1):
            b = bins[k]
            g_k = b.grade_sb if iv.direction == "SB" else -b.grade_sb
            bin_speed_ratios[k].append(v_ratio)
            bin_weights[k].append(w)
            bin_speeds_all[k].append(iv.speed_kmh)
            if is_fast:
                bin_speeds_fast[k].append(iv.speed_kmh)
            bin_year_speeds[k][iv.year].append(iv.speed_kmh)

            if iv.direction == "SB":
                bin_sb_ratios[k].append(v_ratio)
            else:
                bin_nb_ratios[k].append(v_ratio)

            if g_k <= -0.025:
                bin_desc_speeds[k].append(iv.speed_kmh)

            # Empirical Crr fit only on non-steep-descent, daytime, non-extreme intervals
            if g_k > -0.03 and not iv.is_night and span <= 4:
                p_k = max(20.0, p_base * _interp_effort(effort_curve_map, g_k * 100.0))
                crr_obs = solve_empirical_crr(p_k, g_k, iv.speed_kmh, REFERENCE_MASS_KG, b.avg_ele_m)
                bin_crr_obs[k].append(crr_obs)
                bin_crr_w[k].append(w)

    # 4. Build per-1km segment tuples:
    # [startKm, endKm, empiricalCrr, speedRatioP50, habProbAll, habProbFast,
    #  habFloorKmh, descentCapKmh, weatherVulnerability, nbSbRatio, sampleCount]
    segments_out: List[List[Any]] = []
    for k, b in enumerate(bins):
        n_obs = len(bin_speeds_all[k])
        if bin_crr_obs[k]:
            raw_crr = _weighted_median(bin_crr_obs[k], bin_crr_w[k])
            n_crr = len(bin_crr_obs[k])
            shrink = n_crr / (n_crr + 15.0)
            emp_crr = shrink * raw_crr + (1.0 - shrink) * b.osm_crr
            emp_crr = max(0.004, min(0.25, emp_crr))
        else:
            emp_crr = b.osm_crr

        spd_ratio_p50 = _weighted_median(bin_speed_ratios[k], bin_weights[k]) if n_obs else 1.0
        spd_ratio_p50 = max(0.15, min(2.50, spd_ratio_p50))

        # Hike-a-bike probability on uphill/rough segments
        if n_obs > 0 and (b.grade_sb > 0.015 or b.osm_crr >= 0.025):
            slow_all = [s for s in bin_speeds_all[k] if s < 5.5]
            hab_prob_all = len(slow_all) / n_obs
            if bin_speeds_fast[k]:
                slow_fast = [s for s in bin_speeds_fast[k] if s < 5.5]
                hab_prob_fast = len(slow_fast) / len(bin_speeds_fast[k])
            else:
                hab_prob_fast = 0.0
            hab_floor_vals = [s for s in bin_speeds_all[k] if s < 6.0]
            hab_floor = round(float(np.median(hab_floor_vals)), 2) if (hab_prob_all >= 0.25 and hab_floor_vals) else None
        else:
            hab_prob_all = 0.0
            hab_prob_fast = 0.0
            hab_floor = None

        # Empirical descent cap (P85 speed of faster half when grade <= -2.5%)
        desc_vals = bin_desc_speeds[k]
        if b.grade_sb <= -0.025 and len(desc_vals) >= 12:
            arr_d = np.sort(np.asarray(desc_vals, dtype=np.float64))
            upper_half = arr_d[len(arr_d) // 2 :]
            descent_cap: Optional[float] = round(float(np.percentile(upper_half, 85)), 1)
        else:
            descent_cap = None

        # Year-over-year weather/mud/snow vulnerability index
        yr_medians = [
            float(np.median(spds))
            for yr, spds in bin_year_speeds[k].items()
            if len(spds) >= 8
        ]
        if len(yr_medians) >= 4:
            p75_y = float(np.percentile(yr_medians, 75))
            min_y = min(yr_medians)
            vuln = max(0.0, min(0.95, 1.0 - min_y / max(1.0, p75_y)))
        else:
            vuln = 0.0

        # Directional asymmetry (NB / SB) on flat/rolling terrain
        nb_sb: Optional[float] = None
        if abs(b.grade_sb) <= 0.02 and len(bin_nb_ratios[k]) >= 8 and len(bin_sb_ratios[k]) >= 8:
            sb_m = float(np.median(bin_sb_ratios[k]))
            nb_m = float(np.median(bin_nb_ratios[k]))
            if sb_m > 0.1:
                nb_sb = round(max(0.5, min(2.0, nb_m / sb_m)), 3)

        segments_out.append(
            [
                round(b.start_km, 2),
                round(b.end_km, 2),
                round(emp_crr, 4),
                round(spd_ratio_p50, 3),
                round(hab_prob_all, 3),
                round(hab_prob_fast, 3),
                hab_floor,
                descent_cap,
                round(vuln, 3),
                nb_sb,
                n_obs,
            ]
        )

    # 5. Global curves
    day1_ref = float(np.median(fatigue_ratios[1])) if fatigue_ratios[1] else 1.0
    if day1_ref <= 0.1:
        day1_ref = 1.0
    fatigue_by_day: List[Dict[str, Any]] = []
    for d in range(1, 26):
        vals = fatigue_ratios[d]
        if len(vals) >= 20:
            arr_f = np.asarray(vals, dtype=np.float64) / day1_ref
            fatigue_by_day.append(
                {
                    "day": d,
                    "powerMultiplier": round(float(max(0.55, min(1.15, np.median(arr_f)))), 3),
                    "iqr": [
                        round(float(max(0.40, min(1.30, np.percentile(arr_f, 25)))), 3),
                        round(float(max(0.50, min(1.50, np.percentile(arr_f, 75)))), 3),
                    ],
                }
            )

    fresh_ref = float(np.median(alt_fresh[1000] + alt_fresh[1500])) if (alt_fresh[1000] or alt_fresh[1500]) else 1.0
    accl_ref = float(np.median(alt_accl[1000] + alt_accl[1500])) if (alt_accl[1000] or alt_accl[1500]) else fresh_ref
    fresh_ref = max(0.2, fresh_ref)
    accl_ref = max(0.2, accl_ref)
    altitude_factor: List[Dict[str, Any]] = []
    for alt in ALTITUDE_BUCKETS:
        fv = alt_fresh[alt]
        av = alt_accl[alt]
        f_mult = float(np.median(fv)) / fresh_ref if len(fv) >= 20 else 1.0
        a_mult = float(np.median(av)) / accl_ref if len(av) >= 20 else f_mult
        if alt <= 1500:
            f_mult = 1.0
            a_mult = 1.0
        altitude_factor.append(
            {
                "elevationM": alt,
                "freshMultiplier": round(max(0.60, min(1.05, f_mult)), 3),
                "acclimatizedMultiplier": round(max(0.65, min(1.05, a_mult)), 3),
            }
        )

    night_mult: Dict[str, float] = {}
    for cls, default_val in [
        ("paved", 0.96),
        ("gravel", 0.91),
        ("roughSingletrack", 0.84),
        ("steepDescent", 0.80),
    ]:
        dv = night_day_buckets[cls]
        nv = night_dark_buckets[cls]
        if len(dv) >= 30 and len(nv) >= 30:
            r = float(np.median(nv)) / max(0.1, float(np.median(dv)))
            night_mult[cls] = round(max(0.55, min(1.00, r)), 3)
        else:
            night_mult[cls] = default_val

    physics_model: Dict[str, Any] = {
        "version": 1,
        "sampleRiders": len(rider_p_base),
        "yearsCovered": list(years_covered),
        "effortByGrade": effort_by_grade,
        "fatigueByDay": fatigue_by_day,
        "altitudeFactor": altitude_factor,
        "nightMultiplier": night_mult,
    }
    if ftp_calibration:
        physics_model["ftpCalibration"] = ftp_calibration

    segments_file = {
        "binSizeKm": bin_size_km,
        "segments": segments_out,
    }
    return physics_model, segments_file, rider_p_base, fast_thresh
