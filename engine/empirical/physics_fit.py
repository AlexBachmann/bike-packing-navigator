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
ALTITUDE_PHYSIOLOGICAL_PRIORS: Dict[int, Tuple[float, float]] = {
    1000: (1.00, 1.00),
    1500: (1.00, 1.00),
    2000: (0.96, 0.98),
    2500: (0.90, 0.95),
    3000: (0.84, 0.91),
    3500: (0.77, 0.86),
}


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


def _interp_altitude(alt_table: Sequence[Dict[str, Any]], ele_m: float, day_num: float) -> float:
    if not alt_table:
        return 1.0
    xs = [float(row["elevationM"]) for row in alt_table]
    fresh_ys = [float(row["freshMultiplier"]) for row in alt_table]
    accl_ys = [float(row["acclimatizedMultiplier"]) for row in alt_table]

    def _lerp(ys: List[float]) -> float:
        if ele_m <= xs[0]:
            return ys[0]
        if ele_m >= xs[-1]:
            return ys[-1]
        i = bisect.bisect_right(xs, ele_m) - 1
        dx = xs[i + 1] - xs[i]
        if dx <= 1e-9:
            return ys[i]
        t = (ele_m - xs[i]) / dx
        return ys[i] + t * (ys[i + 1] - ys[i])

    fresh = _lerp(fresh_ys)
    accl = _lerp(accl_ys)
    accl_blend = max(0.0, min(1.0, (float(day_num) - 3.0) / 7.0))
    return max(0.60, min(1.05, fresh + accl_blend * (accl - fresh)))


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

    # 1. Estimate per-rider baseline power P_base(r) on sustained moving non-descending intervals
    # Exclude negative grades (< -0.5%) and slow HAB steps (< 6 km/h) so P_base reflects moving output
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
        if -0.005 <= g <= 0.015 and b.osm_crr <= 0.014 and iv.dt_sec <= 900.0 and iv.speed_kmh >= 6.0:
            if iv.day_num <= 5:
                rider_strict_p[iv.rider_slug].append(p_obs)
            rider_loose_p[iv.rider_slug].append(p_obs)
        elif -0.005 <= g <= 0.025 and b.osm_crr <= 0.020 and iv.dt_sec <= 1200.0 and iv.speed_kmh >= 6.0:
            rider_loose_p[iv.rider_slug].append(p_obs)
        if -0.005 <= g <= 0.04 and iv.speed_kmh >= 5.0:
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

    # 2. Fit effort-by-grade curve on clean firm segments (day <= 5, dt <= 900s, osm_crr <= 0.016)
    grade_ratios: Dict[float, List[float]] = defaultdict(list)
    for iv in all_intervals:
        if iv.day_num > 5 or iv.dt_sec > 900.0 or iv.is_night:
            continue
        p_base = rider_p_base.get(iv.rider_slug)
        if not p_base:
            continue
        k = int(iv.mid_s_km / bin_size_km)
        if k < 0 or k >= n_bins:
            continue
        b = bins[k]
        if b.osm_crr > 0.016:
            continue
        g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
        g_pct = g * 100.0
        if g_pct < -12.0 or g_pct > 18.0:
            continue
        if g > 0.0 and iv.speed_kmh < 6.0:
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
                if b.osm_crr > 0.028:
                    continue
                g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
                g_pct = g * 100.0
                if _nearest_grade_bucket(g_pct) != bkt:
                    continue
                if g > 0.0 and iv.speed_kmh < 6.0:
                    continue
                p_obs = power_needed_for_speed(
                    iv.speed_kmh, g, b.osm_crr, REFERENCE_MASS_KG, elevation_meters=b.avg_ele_m
                )
                ratio = p_obs / p_base
                if 0.0 <= ratio <= 3.0:
                    grade_ratios[bkt].append(ratio)

    effort_curve_map: Dict[float, float] = {}
    effort_by_grade: List[Dict[str, Any]] = []
    prev_pos_mult = 1.00
    for bkt in GRADE_BUCKETS:
        vals = grade_ratios[bkt]
        if bkt == 0.0:
            mult = 1.00
        elif vals:
            raw = float(np.median(vals))
            if bkt <= -5.0:
                mult = max(0.25, min(0.65, raw))
            elif bkt < 0.0:
                mult = max(0.45, min(0.90, raw))
            else:
                mult = max(1.00, min(1.35, raw))
                mult = max(prev_pos_mult, mult)
                prev_pos_mult = mult
        elif bkt <= -5.0:
            mult = 0.30
        elif bkt < 0.0:
            mult = 0.55
        else:
            mult = prev_pos_mult
        effort_curve_map[bkt] = mult
        effort_by_grade.append(
            {
                "gradePct": bkt,
                "powerMultiplier": round(mult, 3),
                "sampleCount": len(vals),
            }
        )

    # 2b. Fit power-domain altitudeFactor anchored to Fulco/Bassett physiological priors
    # BEFORE solve_empirical_crr so empirical Crr and altitude hypoxia never double-count.
    alt_fresh_p: Dict[int, List[float]] = defaultdict(list)
    alt_accl_p: Dict[int, List[float]] = defaultdict(list)
    for iv in all_intervals:
        if iv.is_night:
            continue
        p_base = rider_p_base.get(iv.rider_slug)
        if not p_base:
            continue
        k = int(iv.mid_s_km / bin_size_km)
        if k < 0 or k >= n_bins:
            continue
        b = bins[k]
        if b.osm_crr > 0.016:
            continue
        g = b.grade_sb if iv.direction == "SB" else -b.grade_sb
        if g < 0.01:
            continue
        eff_mult = _interp_effort(effort_curve_map, g * 100.0)
        p_obs = power_needed_for_speed(
            iv.speed_kmh, g, b.osm_crr, REFERENCE_MASS_KG, elevation_meters=b.avg_ele_m
        )
        p_ratio = p_obs / max(20.0, p_base * eff_mult)
        if not (0.2 <= p_ratio <= 2.2):
            continue
        alt_bkt = min(ALTITUDE_BUCKETS, key=lambda a: abs(a - b.avg_ele_m))
        if iv.day_num <= 5:
            alt_fresh_p[alt_bkt].append(p_ratio)
        elif iv.day_num >= 8:
            alt_accl_p[alt_bkt].append(p_ratio)

    fresh_ref_vals = alt_fresh_p[1000] + alt_fresh_p[1500]
    accl_ref_vals = alt_accl_p[1000] + alt_accl_p[1500]
    fresh_ref_p = max(0.3, float(np.median(fresh_ref_vals))) if len(fresh_ref_vals) >= 15 else 1.0
    accl_ref_p = max(0.3, float(np.median(accl_ref_vals))) if len(accl_ref_vals) >= 15 else fresh_ref_p

    altitude_factor: List[Dict[str, Any]] = []
    prev_f = 1.0
    prev_a = 1.0
    for alt in ALTITUDE_BUCKETS:
        prior_f, prior_a = ALTITUDE_PHYSIOLOGICAL_PRIORS[alt]
        if alt <= 1500:
            f_mult = 1.0
            a_mult = 1.0
        else:
            fv = alt_fresh_p[alt]
            av = alt_accl_p[alt]
            if len(fv) >= 20:
                emp_f = float(np.median(fv)) / fresh_ref_p
                f_mult = 0.5 * prior_f + 0.5 * emp_f
            else:
                f_mult = prior_f
            if len(av) >= 20:
                emp_a = float(np.median(av)) / accl_ref_p
                a_mult = 0.5 * prior_a + 0.5 * emp_a
            else:
                a_mult = prior_a
            f_mult = max(prior_f - 0.05, min(prior_f + 0.05, f_mult))
            a_mult = max(prior_a - 0.05, min(prior_a + 0.05, a_mult))
            f_mult = min(prev_f, f_mult)
            a_mult = min(prev_a, a_mult)
            a_mult = max(f_mult, a_mult)
        prev_f = f_mult
        prev_a = a_mult
        altitude_factor.append(
            {
                "elevationM": alt,
                "freshMultiplier": round(f_mult, 3),
                "acclimatizedMultiplier": round(a_mult, 3),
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
        alt_mult = _interp_altitude(altitude_factor, b_mid.avg_ele_m, iv.day_num)
        p_eff = max(20.0, p_base * eff_mult * alt_mult)
        v_pred = solve_riding_speed(
            p_eff, g_mid, b_mid.osm_crr, REFERENCE_MASS_KG, elevation_meters=b_mid.avg_ele_m
        )
        v_ratio = max(0.10, min(3.50, iv.speed_kmh / max(0.5, v_pred)))

        # Power-domain residual tracking for multi-day fatigue on clean non-descending intervals
        if 1 <= iv.day_num <= 25 and g_mid > -0.01 and b_mid.osm_crr <= 0.020 and not iv.is_night:
            p_obs_mid = power_needed_for_speed(
                iv.speed_kmh, g_mid, b_mid.osm_crr, REFERENCE_MASS_KG, elevation_meters=b_mid.avg_ele_m
            )
            p_fatigue_ratio = p_obs_mid / max(20.0, p_base * eff_mult * alt_mult)
            if 0.25 <= p_fatigue_ratio <= 2.25:
                fatigue_ratios[iv.day_num].append(p_fatigue_ratio)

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

        traversed_grades = [
            (bins[j].grade_sb if iv.direction == "SB" else -bins[j].grade_sb)
            for j in range(k_lo, k_hi + 1)
        ]
        is_clean_descent = (
            iv.speed_kmh >= 8.0
            and g_mid <= -0.02
            and max(traversed_grades) <= 0.015
            and (sum(1 for tg in traversed_grades if tg <= -0.015) / len(traversed_grades)) >= 0.75
        )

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

            if is_clean_descent and g_k <= -0.025:
                bin_desc_speeds[k].append(iv.speed_kmh)

            # Empirical Crr fit only on non-steep-descent, daytime, non-extreme intervals
            if g_k > -0.03 and not iv.is_night and span <= 4:
                alt_k = _interp_altitude(altitude_factor, b.avg_ele_m, iv.day_num)
                p_k = max(20.0, p_base * _interp_effort(effort_curve_map, g_k * 100.0) * alt_k)
                crr_obs = solve_empirical_crr(p_k, g_k, iv.speed_kmh, REFERENCE_MASS_KG, b.avg_ele_m)
                bin_crr_obs[k].append(crr_obs)
                bin_crr_w[k].append(w)

    # 4. Build per-1km segment tuples:
    # [startKm, endKm, empiricalCrr, speedRatioP50, habProbAll, habProbFast,
    #  habFloorKmh, descentCapKmh, weatherVulnerability, nbSbRatio, sampleCount]
    segments_out: List[List[Any]] = []
    for k, b in enumerate(bins):
        n_obs = len(bin_speeds_all[k])
        crr_floor = 0.0050 if b.osm_crr < 0.008 else 0.0065
        if bin_crr_obs[k]:
            raw_crr = _weighted_median(bin_crr_obs[k], bin_crr_w[k])
            n_crr = len(bin_crr_obs[k])
            shrink = n_crr / (n_crr + 15.0)
            emp_crr = shrink * raw_crr + (1.0 - shrink) * b.osm_crr
            emp_crr = max(crr_floor, min(0.25, emp_crr))
        else:
            emp_crr = max(crr_floor, b.osm_crr)
        if b.grade_sb < -0.015:
            emp_crr = min(emp_crr, max(crr_floor, 2.2 * b.osm_crr))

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

        # Clean non-straddling empirical descent cap (P90 without slow-speed span bias)
        desc_vals = bin_desc_speeds[k]
        if b.grade_sb <= -0.025 and len(desc_vals) >= 8:
            descent_cap: Optional[float] = round(float(np.percentile(desc_vals, 90)), 1)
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
                    "powerMultiplier": round(float(max(0.65, min(1.10, np.median(arr_f)))), 3),
                    "iqr": [
                        round(float(max(0.40, min(1.30, np.percentile(arr_f, 25)))), 3),
                        round(float(max(0.50, min(1.50, np.percentile(arr_f, 75)))), 3),
                    ],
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
