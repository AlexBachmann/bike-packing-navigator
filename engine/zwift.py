"""
engine.zwift - Generate Zwift (.zwo) structured ERG workouts from route telemetry.

Translates real-world elevation profiles, climb boundaries, pass metadata, and
OSM-derived surface rolling resistance into Zwift XML (.zwo) workouts with a
real approach warmup stretch, smoothed gradient blocks, target cadences, and
on-screen guidebook callouts.
"""

from __future__ import annotations

import bisect
from dataclasses import dataclass
import math
from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple
import unicodedata
import xml.etree.ElementTree as ET

from engine.utils.io import atomic_write_text, read_json
from engine.utils.units import meters_to_feet

GRAVITY = 9.80665
DEFAULT_FTP_WATTS = 250.0
DEFAULT_WEIGHT_KG = 90.0
DEFAULT_CDA = 0.48  # Aligned with frontend CyclingPhysicsEngine.CDA
DRIVETRAIN_EFF = 0.96
SLICE_STEP_KM = 0.1  # 100 m resampling
SMOOTH_WINDOW_SLICES = 5  # 500 m centered moving average
WARMUP_MIN_S = 300
WARMUP_MAX_S = 600
COOLDOWN_DURATION_S = 300


@dataclass
class WorkoutSegment:
    """Aggregated workout segment representing a uniform climb/approach block."""

    start_km: float
    end_km: float
    length_m: float
    start_ele_m: float
    end_ele_m: float
    grade: float
    crr: float
    effective_grade: float
    surface_label: str
    power_ftp: float
    cadence: int
    duration_s: int
    textevents: List[Tuple[int, str]]


@dataclass
class GeneratedWorkoutSummary:
    """Summary telemetry for a generated .zwo workout file."""

    index: int
    pass_id: str
    pass_name: str
    state: str
    workout_name: str
    filename: str
    output_path: Path
    warmup_start_km: float
    climb_start_km: float
    summit_km: float
    climb_km: float
    elevation_gain_m: float
    summit_ele_m: float
    warmup_duration_s: int
    climb_duration_s: int
    cooldown_duration_s: int
    total_duration_s: int
    block_count: int
    dominant_surface: str
    is_iconic: bool
    difficulty: str


def normalize_ascii(text: str) -> str:
    """Normalize text to clean printable ASCII for Zwift XML compatibility."""
    if not text:
        return ""
    replacements = {
        "\u2014": "-",  # em dash
        "\u2013": "-",  # en dash
        "\u2212": "-",  # minus sign
        "\u2018": "'",  # left single quote
        "\u2019": "'",  # right single quote
        "\u201c": '"',  # left double quote
        "\u201d": '"',  # right double quote
        "\u2026": "...",  # ellipsis
        "\u00a0": " ",  # nbsp
    }
    cleaned = text
    for src, dst in replacements.items():
        cleaned = cleaned.replace(src, dst)
    cleaned = unicodedata.normalize("NFKD", cleaned)
    ascii_bytes = cleaned.encode("ascii", "ignore")
    result = ascii_bytes.decode("ascii")
    # Collapse excess whitespace
    return re.sub(r"\s+", " ", result).strip()


def _truncate_message(text: str, max_len: int = 135) -> str:
    """Truncate a Zwift textevent banner cleanly without cutting words awkwardly."""
    clean = normalize_ascii(text)
    if len(clean) <= max_len:
        return clean
    clipped = clean[: max_len - 3].rsplit(" ", 1)[0].rstrip(".,;:-")
    return f"{clipped}..."


def _resolve_route_metadata(route_dir: Path) -> Tuple[str, str]:
    """
    Resolve (route_title, badge_prefix) dynamically from routes.json when available,
    falling back to humanized route directory name.
    """
    slug = route_dir.name
    manifest_candidates = [
        route_dir.parents[1] / "routes.json" if len(route_dir.parents) >= 2 else None,
        Path(__file__).resolve().parents[1] / "public" / "data" / "routes.json",
    ]
    for candidate in manifest_candidates:
        if candidate is not None and candidate.exists():
            try:
                manifest = read_json(candidate, default={})
                for r in manifest.get("routes", []):
                    if r.get("id") == slug:
                        title = normalize_ascii(str(r.get("name") or slug))
                        badge = normalize_ascii(str(r.get("badge") or r.get("shortName") or slug[:4].upper()))
                        if slug == "tour-divide-2025" and badge == "TD2":
                            badge = "TD25"
                        return title, badge
            except Exception:
                pass
    human = normalize_ascii(slug.replace("-", " ").replace("_", " ").title())
    if slug == "tour-divide-2025":
        return human, "TD25"
    initials = "".join(w[0].upper() for w in human.split() if w)[:4] or "RT"
    return human, initials


def select_big_passes(
    passes: Sequence[Dict[str, Any]],
    all_passes: bool = False,
    climbs_by_id: Optional[Dict[str, Dict[str, Any]]] = None,
    fallback_limit: int = 10,
) -> List[Dict[str, Any]]:
    """
    Select major passes (iconic OR difficult/extreme) sorted along route order.
    If no passes qualify (common on uncurated routes), falls back to the top
    passes ranked by linked climb FIETS/gain or pass elevation.
    """
    selected = []
    for p in passes:
        is_iconic = bool(p.get("is_iconic", False))
        difficulty = str(p.get("difficulty", "")).lower()
        if all_passes or is_iconic or difficulty in ("difficult", "extreme"):
            selected.append(p)

    if not selected and passes:
        def _rank_key(item: Dict[str, Any]) -> Tuple[float, float]:
            cid = item.get("climb_id") or item.get("climbId")
            climb = climbs_by_id.get(cid) if (climbs_by_id and cid) else None
            score = float(climb.get("fiets_score") or climb.get("elevationGainMeters") or climb.get("elevation_gain_m") or 0.0) if climb else 0.0
            ele = float(item.get("elevation_m", item.get("elevationMeters", 0.0)) or 0.0)
            return (score, ele)

        selected = sorted(passes, key=_rank_key, reverse=True)[:fallback_limit]

    selected.sort(key=lambda item: float(item.get("route_km", item.get("km", 0.0))))
    return selected


def _interpolate_elevation(
    track_kms: Sequence[float],
    track_eles: Sequence[float],
    target_km: float,
) -> float:
    """Linearly interpolate elevation (m) at target_km along the route track."""
    if not track_kms:
        return 0.0
    if target_km <= track_kms[0]:
        return track_eles[0]
    if target_km >= track_kms[-1]:
        return track_eles[-1]

    idx = bisect.bisect_right(track_kms, target_km)
    if idx <= 0:
        return track_eles[0]
    if idx >= len(track_kms):
        return track_eles[-1]

    km0, km1 = track_kms[idx - 1], track_kms[idx]
    e0, e1 = track_eles[idx - 1], track_eles[idx]
    if km1 <= km0:
        return e0
    ratio = (target_km - km0) / (km1 - km0)
    return e0 + ratio * (e1 - e0)


def _sample_and_smooth_elevations(
    track_kms: Sequence[float],
    track_eles: Sequence[float],
    start_km: float,
    end_km: float,
    step_km: float = SLICE_STEP_KM,
    window: int = SMOOTH_WINDOW_SLICES,
) -> Tuple[List[float], List[float]]:
    """Resample [start_km, end_km] at ~100 m steps and apply centered moving average."""
    total_km = max(0.05, end_km - start_km)
    num_steps = max(2, int(round(total_km / step_km)))
    kms: List[float] = []
    raw_eles: List[float] = []

    for i in range(num_steps + 1):
        km = start_km + (total_km * i / num_steps)
        kms.append(km)
        raw_eles.append(_interpolate_elevation(track_kms, track_eles, km))

    if window <= 1 or len(raw_eles) < 3:
        return kms, raw_eles

    half = window // 2
    smoothed: List[float] = []
    n = len(raw_eles)
    for i in range(n):
        acc = 0.0
        for offset in range(-half, half + 1):
            j = min(max(i + offset, 0), n - 1)
            acc += raw_eles[j]
        smoothed.append(acc / (2 * half + 1))

    return kms, smoothed


def resolve_climb_window(
    pass_item: Dict[str, Any],
    climbs_by_id: Dict[str, Dict[str, Any]],
    climbs_sorted: Sequence[Dict[str, Any]],
    track_kms: Sequence[float],
    track_eles: Sequence[float],
) -> Tuple[float, float, Optional[Dict[str, Any]]]:
    """
    Resolve (climb_start_km, summit_km, climb_dict) for a pass.

    Uses climb_id when available, extending contiguous short climbs (<3 km),
    or walks backward along the smoothed elevation profile when climb_id is None.
    """
    summit_km = float(pass_item.get("route_km", pass_item.get("km", 0.0)))
    climb_id = pass_item.get("climb_id") or pass_item.get("climbId")
    primary_climb = climbs_by_id.get(climb_id) if climb_id else None

    # Guard against climb_id pointing to a small bump *after* the pass summit (e.g., Fleecer Ridge)
    if primary_climb is not None and float(primary_climb["start_km"]) > summit_km + 0.2:
        preceding = [
            c
            for c in climbs_sorted
            if float(c["start_km"]) < summit_km and abs(float(c["end_km"]) - summit_km) <= 1.5
        ]
        if preceding:
            primary_climb = max(preceding, key=lambda c: float(c.get("elevation_gain_m", 0.0)))
        else:
            primary_climb = None

    if primary_climb is not None:
        c_start = float(primary_climb["start_km"])
        c_end = max(float(primary_climb["end_km"]), summit_km)
        length_km = c_end - c_start

        if length_km < 3.0:
            # Check for directly contiguous preceding climb (gap <= 1.0 km)
            idx = next(
                (i for i, c in enumerate(climbs_sorted) if c["id"] == primary_climb["id"]),
                -1,
            )
            while idx > 0:
                prev_c = climbs_sorted[idx - 1]
                gap = c_start - float(prev_c["end_km"])
                if gap <= 1.0:
                    c_start = float(prev_c["start_km"])
                    idx -= 1
                    if (c_end - c_start) >= 3.0:
                        break
                else:
                    break

        if (c_end - c_start) >= 3.0:
            return max(0.0, c_start), c_end, primary_climb

    # When climb_id is None, check for a major approach climb ending within 6 km of the pass
    nearby_approaches = [
        c
        for c in climbs_sorted
        if (summit_km - 6.0) <= float(c["end_km"]) <= (summit_km + 0.5)
        and float(c.get("elevation_gain_m", 0.0)) >= 150.0
    ]
    if nearby_approaches:
        best = max(nearby_approaches, key=lambda c: float(c.get("elevation_gain_m", 0.0)))
        c_start = float(best["start_km"])
        c_end = max(float(best["end_km"]), summit_km)
        if (c_end - c_start) >= 3.0:
            return max(0.0, c_start), c_end, best

    # Walk backward along smoothed elevation profile (up to 25 km back)
    lookback_km = 25.0
    walk_start = max(0.0, summit_km - lookback_km)
    kms, eles = _sample_and_smooth_elevations(
        track_kms, track_eles, walk_start, summit_km, step_km=0.1, window=5
    )

    # Walk backward from summit (index len-1 down to 0)
    min_ele = eles[-1]
    min_idx = len(eles) - 1
    for i in range(len(eles) - 2, -1, -1):
        dist_from_summit = summit_km - kms[i]
        if eles[i] < min_ele:
            min_ele = eles[i]
            min_idx = i
        elif dist_from_summit >= 2.0 and (eles[i] - min_ele) > 100.0:
            break

    climb_start = kms[min_idx]
    if (summit_km - climb_start) < 3.0:
        climb_start = max(0.0, summit_km - 3.0)

    if primary_climb is not None:
        c_end = max(float(primary_climb["end_km"]), summit_km)
        climb_start = min(climb_start, float(primary_climb["start_km"]))
        return max(0.0, climb_start), c_end, primary_climb

    return max(0.0, climb_start), summit_km, primary_climb


def _surface_crr_and_label(
    surfaces: Sequence[Sequence[Any]],
    surf_starts: Sequence[float],
    start_km: float,
    end_km: float,
) -> Tuple[float, str]:
    """
    Determine dominant surface Crr and human-readable label for [start_km, end_km].
    Aligned with frontend canonical TerrainProfileService Crr scale.
    """
    if not surfaces:
        return 0.0140, "Unpaved Gravel"

    mid_km = 0.5 * (start_km + end_km)
    idx = bisect.bisect_right(surf_starts, mid_km) - 1
    idx = max(0, min(idx, len(surfaces) - 1))

    # Check overlapping intervals to pick longest overlap in this slice
    best_overlap = -1.0
    best_entry = surfaces[idx]
    scan = max(0, idx - 2)
    while scan < len(surfaces):
        entry = surfaces[scan]
        s0, s1 = float(entry[0]), float(entry[1])
        if s0 > end_km:
            break
        overlap = min(end_km, s1) - max(start_km, s0)
        if overlap > best_overlap:
            best_overlap = overlap
            best_entry = entry
        scan += 1

    highway = str(best_entry[2] or "").lower()
    surface = str(best_entry[3] or "").lower()
    tracktype = str(best_entry[4] or "").lower()

    if surface in ("paved", "asphalt", "concrete", "chipseal"):
        return 0.0055, "Paved"
    if tracktype == "grade1" or surface in ("compacted", "fine_gravel"):
        return 0.0100, "Compacted Hardpack (grade1)"
    if tracktype == "grade2" or surface in ("gravel", "unpaved"):
        return 0.0140, "Unpaved Gravel (grade2)"
    if tracktype == "grade3" or surface in ("dirt", "ground", "earth"):
        return 0.0220, "Rough Dirt (grade3)"
    if tracktype in ("grade4", "grade5") or surface in ("sand", "rock", "mud") or highway == "path":
        return 0.0380, f"Rough Backcountry ({tracktype or surface or 'path'})"
    return 0.0140, "Unpaved Gravel"


def _power_ftp_from_effective_grade(g_eff: float) -> float:
    """Map effective grade (slope + Crr adjustment) to %FTP target."""
    if g_eff <= -0.02:
        p = 0.50
    elif g_eff <= 0.01:
        p = 0.62
    else:
        p = min(1.12, 0.65 + 3.2 * g_eff)
    p = max(0.45, min(1.12, p))
    return round(p, 2)


def _cadence_from_grade(grade: float) -> int:
    """Map raw gradient to realistic loaded bikepacking target cadence (rpm)."""
    if grade < 0.03:
        return 85
    if grade < 0.06:
        return 80
    if grade < 0.09:
        return 75
    return 70


def _solve_speed_mps(
    power_watts: float,
    grade: float,
    crr: float,
    ele_m: float,
    mass_kg: float = DEFAULT_WEIGHT_KG,
    cda: float = DEFAULT_CDA,
) -> float:
    """Solve steady-state cycling speed (m/s) via bisection for given power and terrain."""
    rho = 1.225 * math.exp(-max(0.0, ele_m) / 8500.0)
    p_wheel = power_watts * DRIVETRAIN_EFF
    theta = math.atan(grade)
    f_grav_roll = mass_kg * GRAVITY * (math.sin(theta) + crr * math.cos(theta))

    def power_required(v: float) -> float:
        f_aero = 0.5 * rho * cda * v * v
        return (f_grav_roll + f_aero) * v

    v_lo, v_hi = 1.8, 11.0
    if power_required(v_lo) >= p_wheel:
        return v_lo
    if power_required(v_hi) <= p_wheel:
        return v_hi

    for _ in range(32):
        v_mid = 0.5 * (v_lo + v_hi)
        if power_required(v_mid) < p_wheel:
            v_lo = v_mid
        else:
            v_hi = v_mid
    return 0.5 * (v_lo + v_hi)


def _build_raw_slices(
    track_kms: Sequence[float],
    track_eles: Sequence[float],
    surfaces: Sequence[Sequence[Any]],
    surf_starts: Sequence[float],
    start_km: float,
    end_km: float,
) -> List[Dict[str, Any]]:
    """Build smoothed 100 m slices for [start_km, end_km]."""
    kms, eles = _sample_and_smooth_elevations(track_kms, track_eles, start_km, end_km)
    slices: List[Dict[str, Any]] = []
    for i in range(len(kms) - 1):
        km0, km1 = kms[i], kms[i + 1]
        length_m = max(1.0, (km1 - km0) * 1000.0)
        e0, e1 = eles[i], eles[i + 1]
        raw_grade = (e1 - e0) / length_m
        grade = max(-0.10, min(0.18, raw_grade))
        crr, surf_label = _surface_crr_and_label(surfaces, surf_starts, km0, km1)
        g_eff = grade + (crr - 0.004)
        slices.append(
            {
                "start_km": km0,
                "end_km": km1,
                "length_m": length_m,
                "start_ele_m": e0,
                "end_ele_m": e1,
                "grade": grade,
                "crr": crr,
                "g_eff": g_eff,
                "surface_label": surf_label,
            }
        )
    return slices


def _finalize_segment_group(
    group: Sequence[Dict[str, Any]],
    ref_ftp: float,
    mass_kg: float,
) -> WorkoutSegment:
    """Aggregate a group of 100 m slices into a single WorkoutSegment."""
    start_km = group[0]["start_km"]
    end_km = group[-1]["end_km"]
    total_len_m = sum(s["length_m"] for s in group)
    start_ele = group[0]["start_ele_m"]
    end_ele = group[-1]["end_ele_m"]
    mid_ele = 0.5 * (start_ele + end_ele)
    avg_grade = sum(s["grade"] * s["length_m"] for s in group) / total_len_m
    avg_crr = sum(s["crr"] * s["length_m"] for s in group) / total_len_m
    avg_g_eff = sum(s["g_eff"] * s["length_m"] for s in group) / total_len_m

    # Dominant surface label by length
    surf_lengths: Dict[str, float] = {}
    for s in group:
        lbl = s["surface_label"]
        surf_lengths[lbl] = surf_lengths.get(lbl, 0.0) + s["length_m"]
    dominant_surface = max(surf_lengths.items(), key=lambda kv: kv[1])[0]

    power_ftp = _power_ftp_from_effective_grade(avg_g_eff)
    cadence = _cadence_from_grade(avg_grade)
    speed_mps = _solve_speed_mps(
        power_watts=power_ftp * ref_ftp,
        grade=avg_grade,
        crr=avg_crr,
        ele_m=mid_ele,
        mass_kg=mass_kg,
    )
    duration_s = max(1, int(round(total_len_m / speed_mps)))

    return WorkoutSegment(
        start_km=start_km,
        end_km=end_km,
        length_m=total_len_m,
        start_ele_m=start_ele,
        end_ele_m=end_ele,
        grade=avg_grade,
        crr=avg_crr,
        effective_grade=avg_g_eff,
        surface_label=dominant_surface,
        power_ftp=power_ftp,
        cadence=cadence,
        duration_s=duration_s,
        textevents=[],
    )


def _aggregate_slices_to_segments(
    slices: Sequence[Dict[str, Any]],
    ref_ftp: float,
    mass_kg: float,
    max_seg_len_m: float = 1000.0,
) -> List[WorkoutSegment]:
    """Merge 100 m slices into clean 400-1000 m blocks with Duration >= 30 s."""
    if not slices:
        return []

    # Dynamic max length cap for extra-long climbs (>25 km) to keep block count tidy
    total_climb_m = sum(s["length_m"] for s in slices)
    if total_climb_m > 28000.0:
        max_seg_len_m = max(max_seg_len_m, total_climb_m / 36.0)

    groups: List[List[Dict[str, Any]]] = [[slices[0]]]
    for sl in slices[1:]:
        cur_group = groups[-1]
        cur_len = sum(x["length_m"] for x in cur_group)
        cur_g_eff = sum(x["g_eff"] * x["length_m"] for x in cur_group) / cur_len
        same_surface = sl["surface_label"] == cur_group[-1]["surface_label"]
        similar_grade = abs(sl["g_eff"] - cur_g_eff) < 0.012

        if cur_len < 400.0 or (similar_grade and same_surface and cur_len + sl["length_m"] <= max_seg_len_m):
            cur_group.append(sl)
        else:
            groups.append([sl])

    # Merge any short trailing or internal group whose duration < 30s
    while len(groups) > 1:
        durations = [
            _finalize_segment_group(g, ref_ftp=ref_ftp, mass_kg=mass_kg).duration_s
            for g in groups
        ]
        short_idx = next((i for i, d in enumerate(durations) if d < 30), -1)
        if short_idx == -1:
            break
        if short_idx == 0:
            groups[0] = groups[0] + groups[1]
            groups.pop(1)
        elif short_idx == len(groups) - 1:
            groups[-2] = groups[-2] + groups[-1]
            groups.pop(-1)
        else:
            # Merge with whichever neighbor has closer g_eff
            def _mean_g(grp: Sequence[Dict[str, Any]]) -> float:
                tl = sum(x["length_m"] for x in grp)
                return sum(x["g_eff"] * x["length_m"] for x in grp) / tl

            g_cur = _mean_g(groups[short_idx])
            diff_prev = abs(g_cur - _mean_g(groups[short_idx - 1]))
            diff_next = abs(g_cur - _mean_g(groups[short_idx + 1]))
            if diff_prev <= diff_next:
                groups[short_idx - 1] = groups[short_idx - 1] + groups[short_idx]
                groups.pop(short_idx)
            else:
                groups[short_idx] = groups[short_idx] + groups[short_idx + 1]
                groups.pop(short_idx + 1)

    return [_finalize_segment_group(g, ref_ftp=ref_ftp, mass_kg=mass_kg) for g in groups]


def _compute_warmup_duration(
    track_kms: Sequence[float],
    track_eles: Sequence[float],
    surfaces: Sequence[Sequence[Any]],
    surf_starts: Sequence[float],
    warmup_start_km: float,
    climb_start_km: float,
    ref_ftp: float,
    mass_kg: float,
) -> Tuple[int, str]:
    """Compute realistic duration (clamped to 300-600 s) and surface for the warmup stretch."""
    if climb_start_km <= warmup_start_km + 0.05:
        return WARMUP_MIN_S, "Unpaved Gravel"

    slices = _build_raw_slices(
        track_kms, track_eles, surfaces, surf_starts, warmup_start_km, climb_start_km
    )
    if not slices:
        return WARMUP_MIN_S, "Unpaved Gravel"

    total_time = 0.0
    surf_lengths: Dict[str, float] = {}
    for sl in slices:
        mid_ele = 0.5 * (sl["start_ele_m"] + sl["end_ele_m"])
        speed = _solve_speed_mps(
            power_watts=0.55 * ref_ftp,
            grade=sl["grade"],
            crr=sl["crr"],
            ele_m=mid_ele,
            mass_kg=mass_kg,
        )
        total_time += sl["length_m"] / speed
        lbl = sl["surface_label"]
        surf_lengths[lbl] = surf_lengths.get(lbl, 0.0) + sl["length_m"]

    dominant_surf = max(surf_lengths.items(), key=lambda kv: kv[1])[0]
    clamped = max(WARMUP_MIN_S, min(WARMUP_MAX_S, int(round(total_time))))
    return clamped, dominant_surf


def _attach_textevents(
    segments: List[WorkoutSegment],
    pass_name: str,
    summit_ele_m: float,
) -> None:
    """Attach thoughtful, non-spammy guidebook textevents across climb segments."""
    if not segments:
        return

    n = len(segments)
    total_climb_s = sum(s.duration_s for s in segments)
    climb_start_km = segments[0].start_km
    total_climb_km = segments[-1].end_km - climb_start_km

    # First block: Climb start cue
    first = segments[0]
    first.textevents.append(
        (
            0,
            _truncate_message(
                f"Climb starts! {pass_name}: {total_climb_km:.1f} km to {int(round(summit_ele_m))} m. "
                f"First pitch {first.grade * 100:.1f}% ({first.surface_label})."
            ),
        )
    )

    last_cued_idx = 0
    milestones_hit = set()
    elapsed_s = first.duration_s
    prev_surface = first.surface_label

    for idx in range(1, n):
        seg = segments[idx]
        progress = elapsed_s / max(1, total_climb_s)
        msg: Optional[str] = None

        # Check 25% / 50% / 75% milestones first
        for pct in (0.25, 0.50, 0.75):
            if pct not in milestones_hit and progress >= pct:
                milestones_hit.add(pct)
                rem_km = segments[-1].end_km - seg.start_km
                msg = (
                    f"{int(pct * 100)}% up {pass_name} | km {seg.start_km:.1f} | "
                    f"{int(round(seg.start_ele_m))} m | {rem_km:.1f} km left."
                )
                break

        # Otherwise check steep pitch (>= 7%) or surface change, avoiding back-to-back cues
        if msg is None and (idx - last_cued_idx) >= 2:
            if seg.grade >= 0.07:
                mins = seg.duration_s // 60
                secs = seg.duration_s % 60
                dur_str = f"{mins}:{secs:02d}" if mins > 0 else f"{secs}s"
                msg = (
                    f"Steep pitch ahead: {seg.grade * 100:.1f}% for {dur_str} "
                    f"({seg.surface_label}). Keep steady at {seg.cadence} rpm!"
                )
            elif seg.surface_label != prev_surface:
                msg = (
                    f"Surface shift at km {seg.start_km:.1f}: now on {seg.surface_label} "
                    f"({seg.grade * 100:.1f}% grade)."
                )

        if msg is not None:
            seg.textevents.append((0, _truncate_message(msg)))
            last_cued_idx = idx

        prev_surface = seg.surface_label
        elapsed_s += seg.duration_s


def _build_zwo_xml(
    workout_name: str,
    description: str,
    tags: Sequence[str],
    warmup_duration_s: int,
    warmup_textevents: Sequence[Tuple[int, str]],
    segments: Sequence[WorkoutSegment],
    cooldown_textevents: Sequence[Tuple[int, str]],
    mode: str = "erg",
) -> str:
    """Serialize workout blocks into formatted Zwift .zwo XML ('erg' or 'freeride')."""
    if mode not in ("erg", "freeride"):
        raise ValueError(f"Unsupported Zwift workout mode '{mode}'. Expected 'erg' or 'freeride'.")
    root = ET.Element("workout_file")

    author_el = ET.SubElement(root, "author")
    author_el.text = "Bikepack Navigator"

    name_el = ET.SubElement(root, "name")
    name_el.text = normalize_ascii(workout_name)

    desc_el = ET.SubElement(root, "description")
    desc_el.text = normalize_ascii(description)

    sport_el = ET.SubElement(root, "sportType")
    sport_el.text = "bike"

    tags_el = ET.SubElement(root, "tags")
    for tag in tags:
        clean_tag = normalize_ascii(tag)
        if clean_tag:
            ET.SubElement(tags_el, "tag", {"name": clean_tag})

    workout_el = ET.SubElement(root, "workout")

    # 1. Warmup (2 km approach stretch)
    warmup_el = ET.SubElement(
        workout_el,
        "Warmup",
        {
            "Duration": str(warmup_duration_s),
            "PowerLow": "0.45",
            "PowerHigh": "0.65",
            "Cadence": "85",
        },
    )
    for offset, msg in warmup_textevents:
        ET.SubElement(
            warmup_el,
            "textevent",
            {"timeoffset": str(offset), "message": _truncate_message(msg)},
        )

    # 2. Climb blocks (ERG SteadyState or FreeRide grade-guided)
    for seg in segments:
        if mode == "freeride":
            block_el = ET.SubElement(
                workout_el,
                "FreeRide",
                {
                    "Duration": str(seg.duration_s),
                    "FlatRoad": "0",
                },
            )
            if not seg.textevents:
                ET.SubElement(
                    block_el,
                    "textevent",
                    {
                        "timeoffset": "0",
                        "message": _truncate_message(
                            f"Grade {seg.grade * 100:.1f}% | {seg.surface_label} | "
                            f"Target ~{int(round(seg.power_ftp * 100))}% FTP @ {seg.cadence} rpm"
                        ),
                    },
                )
        else:
            block_el = ET.SubElement(
                workout_el,
                "SteadyState",
                {
                    "Duration": str(seg.duration_s),
                    "Power": f"{seg.power_ftp:.2f}",
                    "Cadence": str(seg.cadence),
                },
            )
        for offset, msg in seg.textevents:
            ET.SubElement(
                block_el,
                "textevent",
                {"timeoffset": str(offset), "message": _truncate_message(msg)},
            )

    # 3. Cooldown (5-minute summit spin-down)
    cooldown_el = ET.SubElement(
        workout_el,
        "Cooldown",
        {
            "Duration": str(COOLDOWN_DURATION_S),
            "PowerLow": "0.60",
            "PowerHigh": "0.40",
            "Cadence": "85",
        },
    )
    for offset, msg in cooldown_textevents:
        ET.SubElement(
            cooldown_el,
            "textevent",
            {"timeoffset": str(offset), "message": _truncate_message(msg)},
        )

    ET.indent(root, space="  ")
    xml_body = ET.tostring(root, encoding="unicode")
    return f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_body}\n'


def generate_route_zwift_workouts(
    route_dir: Path,
    output_dir: Path,
    warmup_km: float = 2.0,
    ftp_watts: float = DEFAULT_FTP_WATTS,
    weight_kg: float = DEFAULT_WEIGHT_KG,
    all_passes: bool = False,
    route_prefix: Optional[str] = None,
    route_title: Optional[str] = None,
    mode: str = "erg",
) -> List[GeneratedWorkoutSummary]:
    """
    Generate Zwift .zwo files for all selected passes of a route dataset.

    Args:
        route_dir: Directory containing route-track.json, surfaces.json, passes.json, climbs.json.
        output_dir: Destination folder for .zwo files.
        warmup_km: Length of the real approach stretch before climb_start_km (default: 2.0 km).
        ftp_watts: Reference FTP for estimating realistic block durations (default: 250 W).
        weight_kg: Total rider + loaded bike weight in kg (default: 90 kg).
        all_passes: Include all passes in passes.json instead of just major ones.
        route_prefix: Prefix used in Zwift workout display names (auto-derived if omitted).
        route_title: Route display title for description/tags (auto-derived if omitted).
        mode: Workout block mode: 'erg' (SteadyState %FTP) or 'freeride' (FreeRide).

    Returns:
        List of GeneratedWorkoutSummary records in route order.
    """
    resolved_title, resolved_prefix = _resolve_route_metadata(route_dir)
    effective_title = normalize_ascii(route_title) if route_title else resolved_title
    effective_prefix = normalize_ascii(route_prefix) if route_prefix else resolved_prefix

    track_data = read_json(route_dir / "route-track.json")
    points = track_data.get("points", [])
    if not points:
        raise ValueError(f"No track points found in {route_dir / 'route-track.json'}")

    track_kms = [float(pt[3]) for pt in points]
    track_eles = [float(pt[2]) for pt in points]

    surfaces: List[List[Any]] = read_json(route_dir / "surfaces.json", default=[])
    surf_starts = [float(s[0]) for s in surfaces]

    passes: List[Dict[str, Any]] = read_json(route_dir / "passes.json", default=[])
    climbs: List[Dict[str, Any]] = read_json(route_dir / "climbs.json", default=[])

    climbs_sorted = sorted(climbs, key=lambda c: float(c.get("start_km", c.get("startKm", 0.0))))
    climbs_by_id = {c["id"]: c for c in climbs_sorted}

    selected_passes = select_big_passes(passes, all_passes=all_passes, climbs_by_id=climbs_by_id)
    output_dir.mkdir(parents=True, exist_ok=True)

    summaries: List[GeneratedWorkoutSummary] = []

    for idx, p in enumerate(selected_passes, start=1):
        pass_id = str(p["id"])
        pass_name = normalize_ascii(str(p["name"]))
        state = normalize_ascii(str(p.get("state", "")))
        difficulty = str(p.get("difficulty", "moderate"))
        is_iconic = bool(p.get("is_iconic", False))
        pass_notes = normalize_ascii(str(p.get("notes", "")))

        climb_start_km, summit_km, climb_dict = resolve_climb_window(
            p, climbs_by_id, climbs_sorted, track_kms, track_eles
        )
        warmup_start_km = max(0.0, climb_start_km - max(0.0, warmup_km))
        actual_warmup_km = climb_start_km - warmup_start_km

        warmup_duration_s, warmup_surf = _compute_warmup_duration(
            track_kms,
            track_eles,
            surfaces,
            surf_starts,
            warmup_start_km,
            climb_start_km,
            ref_ftp=ftp_watts,
            mass_kg=weight_kg,
        )

        raw_slices = _build_raw_slices(
            track_kms, track_eles, surfaces, surf_starts, climb_start_km, summit_km
        )
        segments = _aggregate_slices_to_segments(
            raw_slices, ref_ftp=ftp_watts, mass_kg=weight_kg
        )
        if not segments:
            raise ValueError(f"Generated zero workout segments for pass '{pass_id}'")

        start_ele_m = segments[0].start_ele_m
        summit_ele_m = float(p.get("elevation_m") or segments[-1].end_ele_m)
        elev_gain_m = max(0.0, summit_ele_m - start_ele_m)
        climb_km = summit_km - climb_start_km

        # Dominant surface over climb
        surf_totals: Dict[str, float] = {}
        for seg in segments:
            surf_totals[seg.surface_label] = surf_totals.get(seg.surface_label, 0.0) + seg.length_m
        dominant_surface = max(surf_totals.items(), key=lambda kv: kv[1])[0]

        _attach_textevents(segments, pass_name=pass_name, summit_ele_m=summit_ele_m)

        trail_name = normalize_ascii(str((climb_dict or {}).get("trail_name", "")))
        park_name = normalize_ascii(str((climb_dict or {}).get("park_name", "")))
        context_bits = [bit for bit in (trail_name, park_name) if bit]
        context_str = f" ({' - '.join(context_bits)})" if context_bits else ""

        warmup_events = [
            (
                0,
                f"{pass_name}{f' ({state})' if state else ''} - {actual_warmup_km:.1f} km warmup "
                f"(km {warmup_start_km:.1f}-{climb_start_km:.1f}) on {warmup_surf}.",
            ),
            (
                max(10, warmup_duration_s - 20),
                f"Climb starts ahead: {climb_km:.1f} km, +{int(round(elev_gain_m))} m to {pass_name}!",
            ),
        ]

        summit_note_short = pass_notes.split(".")[0].strip() if pass_notes else ""
        cooldown_events = [
            (
                0,
                f"SUMMIT! {pass_name} - {int(round(summit_ele_m))} m ({int(round(meters_to_feet(summit_ele_m)))} ft). "
                f"{summit_note_short}",
            ),
        ]

        state_suffix = f" ({state})" if state else ""
        workout_name = f"{effective_prefix} {idx:02d} - {pass_name}{state_suffix}"
        description = (
            f"{effective_title}: {pass_name}{state_suffix}{context_str}. "
            f"Includes {actual_warmup_km:.1f} km approach warmup (km {warmup_start_km:.1f}-{climb_start_km:.1f}) "
            f"followed by {climb_km:.1f} km climb (+{int(round(elev_gain_m))} m to {int(round(summit_ele_m))} m) "
            f"on {dominant_surface}. {pass_notes}"
        )

        tags = [effective_title, "Bikepacking", "Climbing"]
        if mode == "freeride":
            tags.append("FreeRide")
        if state:
            tags.append(state)

        xml_content = _build_zwo_xml(
            workout_name=workout_name,
            description=description,
            tags=tags,
            warmup_duration_s=warmup_duration_s,
            warmup_textevents=warmup_events,
            segments=segments,
            cooldown_textevents=cooldown_events,
            mode=mode,
        )

        filename = f"{idx:02d}_{pass_id}.zwo"
        out_path = output_dir / filename
        atomic_write_text(out_path, xml_content, encoding="utf-8")

        climb_duration_s = sum(s.duration_s for s in segments)
        total_duration_s = warmup_duration_s + climb_duration_s + COOLDOWN_DURATION_S

        summaries.append(
            GeneratedWorkoutSummary(
                index=idx,
                pass_id=pass_id,
                pass_name=pass_name,
                state=state,
                workout_name=workout_name,
                filename=filename,
                output_path=out_path,
                warmup_start_km=warmup_start_km,
                climb_start_km=climb_start_km,
                summit_km=summit_km,
                climb_km=climb_km,
                elevation_gain_m=elev_gain_m,
                summit_ele_m=summit_ele_m,
                warmup_duration_s=warmup_duration_s,
                climb_duration_s=climb_duration_s,
                cooldown_duration_s=COOLDOWN_DURATION_S,
                total_duration_s=total_duration_s,
                block_count=len(segments),
                dominant_surface=dominant_surface,
                is_iconic=is_iconic,
                difficulty=difficulty,
            )
        )

    return summaries
