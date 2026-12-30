"""All-time climb leaderboards and strategy statistics from rider telemetry."""

from __future__ import annotations

from typing import Any, Dict, List, Sequence, Tuple

import numpy as np

from .projection import ProjectedPoint
from .segmentation import RiderSummary, StopEpisode


def _find_crossing(
    pts: Sequence[ProjectedPoint],
    target_km: float,
    start_idx: int = 0,
) -> Tuple[int, float, float] | None:
    """Find first monotonic SB crossing of target_km starting at start_idx.

    Returns (next_search_idx, interpolated_ts_utc, gap_seconds) or None.
    """
    n = len(pts)
    for i in range(max(1, start_idx + 1), n):
        p0 = pts[i - 1]
        p1 = pts[i]
        if p0.s_km <= target_km <= p1.s_km and p1.s_km > p0.s_km:
            dt = p1.ts_utc - p0.ts_utc
            if dt <= 0 or dt > 1200.0:  # > 20 min boundary gap rejected
                continue
            if p0.lateral_offset_m > 350.0 or p1.lateral_offset_m > 350.0:
                continue
            t = (target_km - p0.s_km) / (p1.s_km - p0.s_km)
            ts = p0.ts_utc + t * dt
            return i, ts, dt
    return None


def filter_meaningful_climbs(climbs: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    result = []
    for c in climbs:
        length_km = float(c.get("length_km") or (float(c.get("end_km", 0)) - float(c.get("start_km", 0))))
        gain_m = float(c.get("elevation_gain_m") or c.get("elevationGainMeters") or 0)
        is_iconic = bool(c.get("is_iconic") or c.get("isIconic"))
        if length_km >= 1.5 or gain_m >= 100.0 or is_iconic:
            result.append(c)
    return result


def compute_climb_leaderboards(
    climbs: Sequence[Dict[str, Any]],
    rider_tracks: Sequence[Tuple[RiderSummary, List[ProjectedPoint], List[StopEpisode]]],
    top_n: int = 100,
) -> List[Dict[str, Any]]:
    """Compute all-time climb leaderboards and stats keyed by climb.id."""
    selected = filter_meaningful_climbs(climbs)
    if not selected or not rider_tracks:
        return []

    attempts_by_climb: Dict[str, List[Dict[str, Any]]] = {str(c["id"]): [] for c in selected}
    stop_flags_by_climb: Dict[str, List[bool]] = {str(c["id"]): [] for c in selected}
    arrival_hists: Dict[str, List[int]] = {str(c["id"]): [0] * 24 for c in selected}

    # Pre-sort climb boundaries for fast SB scanning
    climb_specs = [
        (
            str(c["id"]),
            float(c["start_km"]),
            float(c["end_km"]),
            float(c.get("length_km") or (float(c["end_km"]) - float(c["start_km"]))),
            float(c.get("elevation_gain_m") or c.get("elevationGainMeters") or 0.0),
        )
        for c in selected
        if float(c["end_km"]) > float(c["start_km"]) + 0.1
    ]

    for summary, pts, stops in rider_tracks:
        if summary.direction != "SB" or len(pts) < 3:
            continue
        min_s = min(p.s_km for p in pts)
        max_s = max(p.s_km for p in pts)
        s_idx = 0
        tz_off_sec = pts[0].tz_offset_min * 60.0

        for cid, c_start, c_end, c_len, c_gain in climb_specs:
            if c_start < min_s or c_end > max_s:
                continue
            cross_a = _find_crossing(pts, c_start, max(0, s_idx - 2))
            if not cross_a:
                continue
            idx_a, t_start, gap_a = cross_a
            cross_b = _find_crossing(pts, c_end, max(0, idx_a - 1))
            if not cross_b:
                continue
            idx_b, t_end, gap_b = cross_b
            s_idx = idx_a

            if c_len >= 4.0 and idx_b <= idx_a:
                continue

            dur = t_end - t_start
            if dur < 60.0 or dur > 86400.0 * 3:
                continue
            vam = (c_gain / (dur / 3600.0)) if c_gain > 0 else 0.0
            if vam > 2200.0:
                continue

            # Reject partial-climb SAG vehicle pickups via per-step speed scan
            has_sag_step = False
            for j in range(max(1, idx_a), min(len(pts), idx_b + 1)):
                dt_s = pts[j].ts_utc - pts[j - 1].ts_utc
                ds_km = pts[j].s_km - pts[j - 1].s_km
                if dt_s > 0.0 and ds_km > 0.2:
                    if (ds_km / (dt_s / 3600.0)) > 48.0:
                        has_sag_step = True
                        break
            if has_sag_step:
                continue

            # Arrival hour bucket (MDT / rider local tz)
            arr_hr = int(((t_start + tz_off_sec) % 86400.0) // 3600.0) % 24
            arrival_hists[cid][arr_hr] += 1

            has_stop = any(st.end_ts > t_start and st.start_ts < t_end for st in stops)
            stop_flags_by_climb[cid].append(has_stop)

            uncert = 0.5 * (gap_a + gap_b)
            avg_spd = c_len / (dur / 3600.0)
            if avg_spd > 40.0:
                continue

            attempts_by_climb[cid].append(
                {
                    "name": summary.name,
                    "slug": summary.slug,
                    "year": summary.year,
                    "category": summary.category,
                    "is_singlespeed": summary.is_singlespeed,
                    "duration_sec": dur,
                    "avg_speed_kmh": avg_spd,
                    "vam": vam,
                    "uncertainty_sec": uncert,
                    "has_stop": has_stop,
                }
            )

    out: List[Dict[str, Any]] = []
    for cid, _c_start, _c_end, _c_len, _c_gain in climb_specs:
        all_att = attempts_by_climb[cid]
        if not all_att:
            continue
        all_durs = [a["duration_sec"] for a in all_att]
        clean_att = sorted([a for a in all_att if not a["has_stop"]], key=lambda a: a["duration_sec"])
        ss_durs = [a["duration_sec"] for a in all_att if a["is_singlespeed"]]
        sflags = stop_flags_by_climb[cid]
        mid_stop_pct = round(100.0 * sum(1 for f in sflags if f) / len(sflags), 1) if sflags else 0.0

        # Deduplicate clean nonstop attempts (keep fastest per rider/year)
        seen = set()
        leaderboard = []
        clean_deduped = []
        for a in clean_att:
            key = (a["slug"], a["year"])
            if key in seen:
                continue
            seen.add(key)
            clean_deduped.append(a)
            if len(leaderboard) < top_n:
                leaderboard.append(
                    {
                        "rank": len(leaderboard) + 1,
                        "name": a["name"],
                        "slug": a["slug"],
                        "year": a["year"],
                        "category": a["category"],
                        "durationSec": int(round(a["duration_sec"])),
                        "avgSpeedKmh": round(a["avg_speed_kmh"], 2),
                        "vamMetersPerHour": int(round(a["vam"])),
                        "uncertaintySec": int(round(a["uncertainty_sec"])),
                    }
                )

        # Preserve full all-time ranked tail beyond top_n as compact [durationSec, name, year] tuples
        top_keys = {(row["slug"], row["year"]) for row in leaderboard}
        cutoff_sec = leaderboard[-1]["durationSec"] if len(leaderboard) >= top_n else 0
        tail_candidates: Dict[Tuple[str, int], Tuple[int, str, int, bool]] = {}
        for a in all_att:
            key = (a["slug"], a["year"])
            if key in top_keys:
                continue
            dur_int = int(round(a["duration_sec"]))
            if len(leaderboard) >= top_n and dur_int < cutoff_sec:
                continue
            is_clean = not a["has_stop"]
            prev = tail_candidates.get(key)
            if prev is None or (is_clean and not prev[3]) or (is_clean == prev[3] and dur_int < prev[0]):
                tail_candidates[key] = (dur_int, a["name"], a["year"], is_clean)

        tail_ranks = [
            [row[0], row[1], row[2]]
            for row in sorted(tail_candidates.values(), key=lambda r: r[0])
        ]

        out.append(
            {
                "climbId": cid,
                "validAttempts": len(all_att),
                "durationSecP10": int(round(float(np.percentile(all_durs, 10)))),
                "durationSecP50": int(round(float(np.percentile(all_durs, 50)))),
                "durationSecP90": int(round(float(np.percentile(all_durs, 90)))),
                "singlespeedP50Sec": int(round(float(np.median(ss_durs)))) if ss_durs else None,
                "midClimbStopPct": mid_stop_pct,
                "arrivalHourHistogram": arrival_hists[cid],
                "leaderboard": leaderboard,
                "tailRanks": tail_ranks,
            }
        )
    return out
