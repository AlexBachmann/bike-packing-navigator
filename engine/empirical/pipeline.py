"""End-to-end orchestrator for building compact empirical race-telemetry datasets."""

from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .climbs import compute_climb_leaderboards
from .clustering import build_hazards_dataset, build_stops_dataset
from .cohorts import build_cohorts_and_ghosts
from .physics_fit import build_route_bins, fit_empirical_physics
from .projection import CanonicalRouteIndex, ProjectedPoint
from .segmentation import MovingInterval, RiderSummary, StopEpisode, segment_rider

logger = logging.getLogger("engine.empirical")


def _write_compact_json(path: Path, data: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)
    return path.stat().st_size


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def build_empirical_datasets(
    route_dir: Path,
    riders_dir: Path,
    output_dir: Path,
    fitness_anchors_path: Optional[Path] = None,
    years: Optional[Sequence[int]] = None,
    bin_size_km: float = 1.0,
) -> Dict[str, Any]:
    """Run all empirical stages and write compact JSON artifacts to `output_dir`."""
    t0 = time.time()
    track_data = _load_json(route_dir / "route-track.json", {})
    track_pts = track_data.get("points") or []
    if not track_pts:
        raise ValueError(f"No track points found in {route_dir / 'route-track.json'}")

    surfaces = _load_json(route_dir / "surfaces.json", [])
    climbs = _load_json(route_dir / "climbs.json", [])
    places = _load_json(route_dir / "places.json", [])
    water_access = _load_json(route_dir / "water_access.json", [])
    turns = _load_json(route_dir / "turns.json", [])
    fitness_anchors = _load_json(fitness_anchors_path, []) if fitness_anchors_path and fitness_anchors_path.exists() else None

    logger.info("Building canonical route index (%d points)...", len(track_pts))
    route_index = CanonicalRouteIndex(track_pts)
    bins = build_route_bins(track_pts, surfaces, bin_size_km=bin_size_km)

    year_dirs = sorted(p for p in riders_dir.iterdir() if p.is_dir() and p.name.isdigit())
    if years:
        allowed = set(int(y) for y in years)
        year_dirs = [p for p in year_dirs if int(p.name) in allowed]

    years_seen: List[int] = []
    all_stops: List[StopEpisode] = []
    all_intervals: List[MovingInterval] = []
    summaries: List[RiderSummary] = []
    rider_tracks_for_climbs: List[Tuple[RiderSummary, List[ProjectedPoint], List[StopEpisode]]] = []
    rider_docs_and_tracks: List[Tuple[Dict[str, Any], RiderSummary, List[ProjectedPoint]]] = []
    polyline_records: List[Tuple[str, int, np.ndarray, np.ndarray]] = []
    rider_finish_days: Dict[str, float] = {}

    rider_count = 0
    for ydir in year_dirs:
        yr = int(ydir.name)
        years_seen.append(yr)
        files = sorted(ydir.glob("*.json"))
        logger.info("Projecting & segmenting %d riders for %d...", len(files), yr)
        for fp in files:
            doc = _load_json(fp, None)
            if not isinstance(doc, dict):
                continue
            tps = doc.get("trackpoints") or []
            if not tps:
                continue
            rider_count += 1
            proj, direction = route_index.project_rider_trackpoints(tps, doc.get("direction"))
            if not proj:
                continue
            stops, intervals, summary = segment_rider(doc, proj, direction)
            if summary is None:
                continue

            # Keep polyline coordinates for nav-trap/reroute detection
            poly = doc.get("polyline")
            if isinstance(poly, list) and len(poly) >= 5:
                arr_p = np.asarray(poly, dtype=np.float64)
                polyline_records.append((summary.slug, yr, arr_p[:, 0], arr_p[:, 1]))
            else:
                polyline_records.append(
                    (
                        summary.slug,
                        yr,
                        np.array([p.lat for p in proj], dtype=np.float64),
                        np.array([p.lng for p in proj], dtype=np.float64),
                    )
                )

            all_stops.extend(stops)
            all_intervals.extend(intervals)
            summaries.append(summary)
            rider_tracks_for_climbs.append((summary, proj, stops))
            # Drop heavy trackpoints list before retaining doc for cohorts
            slim_doc = {k: v for k, v in doc.items() if k not in ("trackpoints", "polyline")}
            rider_docs_and_tracks.append((slim_doc, summary, proj))
            if summary.finish_seconds:
                rider_finish_days[summary.slug] = summary.finish_seconds / 86400.0

    years_covered = (min(years_seen), max(years_seen)) if years_seen else (0, 0)
    logger.info(
        "Stage 1 done in %.1fs: %d riders, %d stops, %d moving intervals.",
        time.time() - t0,
        rider_count,
        len(all_stops),
        len(all_intervals),
    )

    # Stage C: Physics decomposition & per-1km segments
    t1 = time.time()
    physics_model, segments_file, rider_p_base, fast_thresh = fit_empirical_physics(
        bins=bins,
        all_intervals=all_intervals,
        bin_size_km=bin_size_km,
        years_covered=years_covered,
        fitness_anchors=fitness_anchors,
        rider_finish_days=rider_finish_days,
    )
    logger.info("Physics fit done in %.1fs (%d riders calibrated, fast_thresh=%.1f W).", time.time() - t1, len(rider_p_base), fast_thresh)

    # Tag fast riders for stop clustering
    fast_slugs = {s for s, p in rider_p_base.items() if p >= fast_thresh}
    for st in all_stops:
        st.is_fast_rider = st.rider_slug in fast_slugs
    for sm in summaries:
        sm.is_fast_rider = sm.slug in fast_slugs

    # Stage D: Climb leaderboards
    t2 = time.time()
    climb_stats = compute_climb_leaderboards(climbs, rider_tracks_for_climbs)
    logger.info("Climbs done in %.1fs (%d climbs with attempts).", time.time() - t2, len(climb_stats))

    # Stage E: Stops, Town Tax, Hidden POIs, Scratches, Nav Traps, Reroutes
    t3 = time.time()
    stops_file = build_stops_dataset(all_stops, summaries, places, water_access, route_index)
    hazards_file = build_hazards_dataset(summaries, polyline_records, route_index, places, turns)
    logger.info(
        "Clustering done in %.1fs (bivvy=%d, towns=%d, hidden=%d, traps=%d, reroutes=%d).",
        time.time() - t3,
        len(stops_file["bivvyClusters"]),
        len(stops_file["townTax"]),
        len(stops_file["hiddenCandidates"]),
        len(hazards_file["navigationTraps"]),
        len(hazards_file["historicalReroutes"]),
    )

    # Stage F: Cohorts & Virtual Ghosts
    t4 = time.time()
    cohorts_file, ghosts_index_file, ghost_tracks = build_cohorts_and_ghosts(
        rider_docs_and_tracks, route_index.total_km, places
    )
    logger.info(
        "Cohorts & ghosts done in %.1fs (%d archetypes, %d checkpoints, %d ghosts).",
        time.time() - t4,
        len(cohorts_file["archetypes"]),
        len(cohorts_file["checkpoints"]),
        len(ghosts_index_file["ghosts"]),
    )

    # Write outputs atomically
    output_dir.mkdir(parents=True, exist_ok=True)
    bytes_written = 0
    bytes_written += _write_compact_json(output_dir / "physics-model.json", physics_model)
    bytes_written += _write_compact_json(output_dir / "segments.json", segments_file)
    bytes_written += _write_compact_json(output_dir / "stops.json", stops_file)
    bytes_written += _write_compact_json(output_dir / "hazards.json", hazards_file)
    bytes_written += _write_compact_json(output_dir / "cohorts.json", cohorts_file)
    bytes_written += _write_compact_json(output_dir / "climbs.json", climb_stats)

    ghosts_dir = output_dir / "ghosts"
    ghosts_dir.mkdir(parents=True, exist_ok=True)
    bytes_written += _write_compact_json(ghosts_dir / "index.json", ghosts_index_file)
    for gid, gdata in ghost_tracks.items():
        bytes_written += _write_compact_json(ghosts_dir / f"{gid}.json", gdata)

    elapsed = time.time() - t0
    logger.info("All empirical datasets written to %s (%.2f MB total, %.1fs).", output_dir, bytes_written / (1024 * 1024), elapsed)
    return {
        "riders_processed": rider_count,
        "stops_count": len(all_stops),
        "intervals_count": len(all_intervals),
        "bivvy_clusters": len(stops_file["bivvyClusters"]),
        "town_tax_count": len(stops_file["townTax"]),
        "hidden_candidates": len(stops_file["hiddenCandidates"]),
        "navigation_traps": len(hazards_file["navigationTraps"]),
        "historical_reroutes": len(hazards_file["historicalReroutes"]),
        "climb_leaderboards": len(climb_stats),
        "cohort_archetypes": len(cohorts_file["archetypes"]),
        "ghosts_count": len(ghosts_index_file["ghosts"]),
        "total_bytes": bytes_written,
        "elapsed_seconds": round(elapsed, 1),
    }
