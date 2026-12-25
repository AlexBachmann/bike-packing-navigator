"""Target-finish cohort archetypes, checkpoint split percentiles, and virtual ghosts."""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .projection import ProjectedPoint
from .segmentation import RiderSummary


def _parse_duration_str_hours(val: str) -> Optional[float]:
    import re

    s = (val or "").strip()
    m = re.match(r"^(\d+):(\d{1,2}):(\d{1,2})$", s)
    if m:
        return int(m.group(1)) * 24.0 + int(m.group(2)) + int(m.group(3)) / 60.0
    m2 = re.match(r"^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$", s, re.I)
    if m2 and any(m2.groups()):
        return (
            int(m2.group(1) or 0) * 24.0
            + int(m2.group(2) or 0)
            + int(m2.group(3) or 0) / 60.0
            + int(m2.group(4) or 0) / 3600.0
        )
    return None


def _interp_elapsed_at_km(pts: Sequence[ProjectedPoint], target_km: float, direction: str) -> Optional[float]:
    """Interpolate elapsed hours since rider start when crossing target_km."""
    if not pts:
        return None
    t0 = pts[0].ts_utc
    if direction == "SB":
        for i in range(1, len(pts)):
            if pts[i - 1].s_km <= target_km <= pts[i].s_km and pts[i].s_km > pts[i - 1].s_km:
                r = (target_km - pts[i - 1].s_km) / (pts[i].s_km - pts[i - 1].s_km)
                ts = pts[i - 1].ts_utc + r * (pts[i].ts_utc - pts[i - 1].ts_utc)
                return max(0.0, (ts - t0) / 3600.0)
    else:
        for i in range(1, len(pts)):
            if pts[i - 1].s_km >= target_km >= pts[i].s_km and pts[i - 1].s_km > pts[i].s_km:
                r = (pts[i - 1].s_km - target_km) / (pts[i - 1].s_km - pts[i].s_km)
                ts = pts[i - 1].ts_utc + r * (pts[i].ts_utc - pts[i - 1].ts_utc)
                return max(0.0, (ts - t0) / 3600.0)
    return None


def _nearest_town_name(towns: Sequence[Dict[str, Any]], km: float) -> Optional[str]:
    if not towns:
        return None
    best = min(towns, key=lambda t: abs(t["routeKm"] - km))
    if abs(best["routeKm"] - km) <= 60.0:
        return best["name"]
    return None


def _build_town_lookup(places: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    grouped: Dict[str, List[float]] = defaultdict(list)
    for p in places:
        t = (p.get("town") or "").strip()
        rkm = p.get("route_km")
        if t and rkm is not None:
            grouped[t].append(float(rkm))
    return [{"name": k, "routeKm": float(np.median(v))} for k, v in grouped.items()]


def _extract_rider_ghost_samples(
    pts: Sequence[ProjectedPoint],
    step_km: float = 10.0,
) -> List[List[Any]]:
    """Compact ghost track samples: [elapsedSec, routeKm, stopped(0|1)]."""
    if not pts:
        return []
    t0 = pts[0].ts_utc
    samples: List[List[Any]] = [[0, round(pts[0].s_km, 2), 1 if pts[0].stopped else 0]]
    last_s = pts[0].s_km
    for p in pts[1:]:
        if abs(p.s_km - last_s) >= step_km or p.stopped:
            el = max(0, int(round(p.ts_utc - t0)))
            samples.append([el, round(p.s_km, 2), 1 if p.stopped else 0])
            last_s = p.s_km
    # Always include final point
    p_end = pts[-1]
    el_end = max(0, int(round(p_end.ts_utc - t0)))
    if not samples or samples[-1][0] != el_end:
        samples.append([el_end, round(p_end.s_km, 2), 1 if p_end.stopped else 0])
    return samples


def build_cohorts_and_ghosts(
    rider_docs_and_tracks: Sequence[Tuple[Dict[str, Any], RiderSummary, List[ProjectedPoint]]],
    total_km: float,
    places: Sequence[Dict[str, Any]],
) -> Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Dict[str, Any]]]:
    """Build cohorts.json, ghosts/index.json, and ghost track files keyed by ghost_id."""
    towns = _build_town_lookup(places)
    km_grid = [round(k * 50.0, 1) for k in range(int(total_km // 50.0) + 1)]
    if km_grid[-1] < total_km - 5.0:
        km_grid.append(round(total_km, 1))

    # 1. Checkpoint split percentiles from Southbound finishers' leaderboard checkpoints
    cp_hours: Dict[str, List[float]] = defaultdict(list)
    cp_km_candidates: Dict[str, List[float]] = defaultdict(list)
    for doc, sm, pts in rider_docs_and_tracks:
        if sm.direction != "SB" or sm.status != "FIN":
            continue
        cps = doc.get("checkpoints") or {}
        if not isinstance(cps, dict):
            continue
        t0 = pts[0].ts_utc if pts else None
        for cp_name, cp_val in cps.items():
            hrs = _parse_duration_str_hours(str(cp_val))
            if hrs is None or hrs < 0.1 or hrs > 2000.0:
                continue
            cp_hours[cp_name].append(hrs)
            if t0 is not None and pts:
                # Find rider's s_km near this elapsed time to map checkpoint onto canonical route
                target_ts = t0 + hrs * 3600.0
                best_p = min(pts, key=lambda p: abs(p.ts_utc - target_ts))
                if abs(best_p.ts_utc - target_ts) <= 3600.0:
                    cp_km_candidates[cp_name].append(best_p.s_km)

    checkpoints_out: List[Dict[str, Any]] = []
    for cp_name, hrs_list in cp_hours.items():
        if len(hrs_list) < 25 or not cp_km_candidates[cp_name]:
            continue
        checkpoints_out.append(
            {
                "name": cp_name,
                "routeKm": round(float(np.median(cp_km_candidates[cp_name])), 1),
                "p10Hours": round(float(np.percentile(hrs_list, 10)), 2),
                "p50Hours": round(float(np.percentile(hrs_list, 50)), 2),
                "p90Hours": round(float(np.percentile(hrs_list, 90)), 2),
            }
        )
    checkpoints_out.sort(key=lambda c: c["routeKm"])

    # 2. Build cohort archetypes
    finishers = [
        (doc, sm, pts)
        for doc, sm, pts in rider_docs_and_tracks
        if sm.status == "FIN" and sm.finish_seconds and sm.finish_seconds > 86400.0 * 7
    ]
    sb_finishers = [x for x in finishers if x[1].direction == "SB"]
    nb_finishers = [x for x in finishers if x[1].direction == "NB"]

    cohort_defs = [
        ("finish-under-14d", "Under 14 Days", [x for x in sb_finishers if x[1].finish_seconds < 14 * 86400]),  # type: ignore[operator]
        ("finish-14-17d", "14–17 Days", [x for x in sb_finishers if 14 * 86400 <= x[1].finish_seconds < 17 * 86400]),  # type: ignore[operator]
        ("finish-17-21d", "17–21 Days", [x for x in sb_finishers if 17 * 86400 <= x[1].finish_seconds < 21 * 86400]),  # type: ignore[operator]
        ("finish-21-26d", "21–26 Days", [x for x in sb_finishers if 21 * 86400 <= x[1].finish_seconds < 26 * 86400]),  # type: ignore[operator]
        ("finish-26-35d", "26–35 Days", [x for x in sb_finishers if 26 * 86400 <= x[1].finish_seconds < 35 * 86400]),  # type: ignore[operator]
        ("finish-35d-plus", "35+ Days", [x for x in sb_finishers if x[1].finish_seconds >= 35 * 86400]),  # type: ignore[operator]
        ("women-all", "Women (SB Finishers)", [x for x in sb_finishers if x[1].is_women]),
        ("singlespeed-all", "Singlespeed (SB Finishers)", [x for x in sb_finishers if x[1].is_singlespeed]),
        ("northbound-all", "Northbound Finishers", nb_finishers),
    ]

    archetypes: List[Dict[str, Any]] = []
    synthetic_ghosts: Dict[str, Dict[str, Any]] = {}
    ghost_index: List[Dict[str, Any]] = []

    for cid, label, members in cohort_defs:
        if len(members) < 5:
            continue
        fin_hrs = [m[1].finish_seconds / 3600.0 for m in members if m[1].finish_seconds]
        run_pcts = [m[1].run_pct for m in members if m[1].run_pct is not None]
        daily_kms = [total_km / (h / 24.0) for h in fin_hrs if h > 0]
        sleep_per_day = [
            24.0 * (1.0 - (rp / 100.0)) for rp in run_pcts if 10.0 <= rp <= 95.0
        ]

        # Progress curve across 50 km grid
        prog_curve: List[List[float]] = []
        is_nb = cid == "northbound-all"
        direction = "NB" if is_nb else "SB"
        for g_km in km_grid:
            vals = []
            for _doc, _sm, pts in members:
                h = _interp_elapsed_at_km(pts, g_km, direction)
                if h is not None:
                    vals.append(h)
            if len(vals) >= max(3, len(members) // 5):
                prog_curve.append(
                    [
                        g_km,
                        round(float(np.percentile(vals, 10)), 2),
                        round(float(np.percentile(vals, 50)), 2),
                        round(float(np.percentile(vals, 90)), 2),
                    ]
                )

        # Typical day-end milestones (SB cohorts only)
        typical_day_ends: List[Dict[str, Any]] = []
        if not is_nb:
            max_days = min(40, int(math.ceil(float(np.percentile(fin_hrs, 50)) / 24.0)))
            for d in range(1, max_days + 1):
                t_sec = d * 86400.0
                kms = []
                for _doc, _sm, pts in members:
                    t0 = pts[0].ts_utc
                    target_ts = t0 + t_sec
                    if target_ts > pts[-1].ts_utc:
                        continue
                    best_p = min(pts, key=lambda p: abs(p.ts_utc - target_ts))
                    kms.append(best_p.s_km)
                if len(kms) >= max(3, len(members) // 4):
                    med_km = float(np.median(kms))
                    typical_day_ends.append(
                        {
                            "day": d,
                            "routeKmP50": round(med_km, 1),
                            "townName": _nearest_town_name(towns, med_km),
                        }
                    )

        archetypes.append(
            {
                "id": cid,
                "label": label,
                "riderCount": len(members),
                "finishHoursP10": round(float(np.percentile(fin_hrs, 10)), 1),
                "finishHoursP50": round(float(np.percentile(fin_hrs, 50)), 1),
                "finishHoursP90": round(float(np.percentile(fin_hrs, 90)), 1),
                "runPctP50": round(float(np.median(run_pcts)), 1) if run_pcts else 0.0,
                "dailyKmP25": round(float(np.percentile(daily_kms, 25)), 1),
                "dailyKmP50": round(float(np.percentile(daily_kms, 50)), 1),
                "dailyKmP75": round(float(np.percentile(daily_kms, 75)), 1),
                "sleepHoursPerDayP50": round(float(np.median(sleep_per_day)), 1) if sleep_per_day else 0.0,
                "progressCurve": prog_curve,
                "typicalDayEnds": typical_day_ends,
            }
        )

        # Create synthetic median ghost for SB cohorts
        if not is_nb and prog_curve:
            gid = f"median-{cid}"
            samples = [[int(round(row[2] * 3600.0)), row[0], 0] for row in prog_curve]
            samples.sort(key=lambda x: x[0])
            fin_s = int(round(float(np.percentile(fin_hrs, 50)) * 3600.0))
            synthetic_ghosts[gid] = {
                "id": gid,
                "label": f"Median {label}",
                "samples": samples,
            }
            ghost_index.append(
                {
                    "id": gid,
                    "label": f"Median {label}",
                    "kind": "synthetic_cohort",
                    "year": None,
                    "category": label,
                    "finishSeconds": fin_s,
                    "runPct": round(float(np.median(run_pcts)), 1) if run_pcts else None,
                    "file": f"ghosts/{gid}.json",
                }
            )

    # 3. Notable real rider ghosts: top 3 all-time + fastest man & fastest woman per year 2022-2026
    notable: Dict[str, Tuple[Dict[str, Any], RiderSummary, List[ProjectedPoint]]] = {}
    sb_sorted = sorted(sb_finishers, key=lambda x: x[1].finish_seconds or 1e12)
    for item in sb_sorted[:3]:
        gid = f"{item[1].year}-{item[1].slug}"
        notable[gid] = item

    for yr in range(2022, 2027):
        yr_sb = [x for x in sb_sorted if x[1].year == yr]
        if yr_sb:
            fast_overall = yr_sb[0]
            notable[f"{fast_overall[1].year}-{fast_overall[1].slug}"] = fast_overall
        yr_women = [x for x in yr_sb if x[1].is_women]
        if yr_women:
            fast_w = yr_women[0]
            notable[f"{fast_w[1].year}-{fast_w[1].slug}"] = fast_w

    for gid, (_doc, sm, pts) in sorted(notable.items(), key=lambda kv: kv[1][1].finish_seconds or 1e12):
        samples = _extract_rider_ghost_samples(pts, step_km=10.0)
        synthetic_ghosts[gid] = {
            "id": gid,
            "label": f"{sm.name} ({sm.year})",
            "samples": samples,
        }
        ghost_index.append(
            {
                "id": gid,
                "label": f"{sm.name} ({sm.year})",
                "kind": "rider",
                "year": sm.year,
                "category": sm.category,
                "finishSeconds": int(round(sm.finish_seconds or 0)),
                "runPct": sm.run_pct,
                "file": f"ghosts/{gid}.json",
            }
        )

    cohorts_file = {
        "checkpoints": checkpoints_out,
        "archetypes": archetypes,
    }
    ghosts_index_file = {"ghosts": ghost_index}
    return cohorts_file, ghosts_index_file, synthetic_ghosts
