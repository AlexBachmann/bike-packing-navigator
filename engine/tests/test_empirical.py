"""Unit tests for engine.empirical offline telemetry pipeline."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

from engine.empirical.climbs import compute_climb_leaderboards
from engine.empirical.clustering import build_hazards_dataset, build_stops_dataset, dbscan_geo
from engine.empirical.cohorts import build_cohorts_and_ghosts
from engine.empirical.physics_core import (
    barometric_air_density,
    compute_surface_crr,
    haversine_m,
    power_needed_for_speed,
    solar_elevation_deg,
    solve_empirical_crr,
    solve_riding_speed,
)
from engine.empirical.physics_fit import build_route_bins, fit_empirical_physics
from engine.empirical.pipeline import build_empirical_datasets
from engine.empirical.projection import CanonicalRouteIndex
from engine.empirical.segmentation import segment_rider


def _make_straight_track(length_km: float = 20.0, step_km: float = 0.2, ele_fn=None) -> list:
    """Create a synthetic north-to-south track starting at (40.0, -106.0)."""
    pts = []
    dlat_per_km = 1.0 / 111.195
    n = int(round(length_km / step_km)) + 1
    for i in range(n):
        km = round(i * step_km, 4)
        lat = 40.0 - km * dlat_per_km
        lon = -106.0
        ele = ele_fn(km) if ele_fn else 1500.0
        pts.append([lat, lon, ele, km, km * 0.621371])
    return pts


def _make_trackpoint(lat: float, lon: float, ts_iso: str, stopped: bool = False, elapsed_s: int = 0) -> dict:
    return {
        "point": 1,
        "timestamp": ts_iso,
        "lat": lat,
        "lng": lon,
        "stopped": stopped,
        "elapsed_seconds": elapsed_s,
    }


def _iso(hour: int, minute: int = 0, day: int = 15, month: int = 6, year: int = 2025) -> str:
    return f"{year:04d}-{month:02d}-{day:02d}T{hour:02d}:{minute:02d}:00-06:00"


def test_physics_core_roundtrip():
    rho = barometric_air_density(2000.0)
    assert 0.9 < rho < 1.0
    crr = compute_surface_crr("gravel", "grade2", "track")
    assert math.isclose(crr, 0.0123, abs_tol=1e-4)

    p = power_needed_for_speed(20.0, 0.02, 0.012, 90.0, elevation_meters=1800.0)
    v = solve_riding_speed(p, 0.02, 0.012, 90.0, elevation_meters=1800.0, cap_descent=False)
    assert math.isclose(v, 20.0, abs_tol=0.1)

    crr_back = solve_empirical_crr(p, 0.02, 20.0, 90.0, 1800.0)
    assert math.isclose(crr_back, 0.012, abs_tol=0.0005)


def test_solar_elevation_day_vs_night():
    # Colorado summer noon MDT (~18:00 UTC) vs midnight MDT (~06:00 UTC)
    day_alt = solar_elevation_deg(39.0, -106.0, datetime(2025, 6, 21, 18, 30, tzinfo=timezone.utc))
    night_alt = solar_elevation_deg(39.0, -106.0, datetime(2025, 6, 21, 6, 30, tzinfo=timezone.utc))
    assert day_alt > 60.0
    assert night_alt < -20.0


def test_projection_direction_and_switchback_monotonic():
    track = _make_straight_track(length_km=20.0, step_km=0.1)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    # SB rider
    sb_tps = [
        _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + i // 6, (i % 6) * 10))
        for i, km in enumerate([0.0, 2.0, 4.0, 6.0, 8.0, 10.0])
    ]
    proj_sb, dir_sb = idx.project_rider_trackpoints(sb_tps)
    assert dir_sb == "SB"
    assert math.isclose(proj_sb[-1].s_km, 10.0, abs_tol=0.05)

    # NB rider
    nb_tps = [
        _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + i // 6, (i % 6) * 10))
        for i, km in enumerate([10.0, 8.0, 6.0, 4.0, 2.0, 0.0])
    ]
    proj_nb, dir_nb = idx.project_rider_trackpoints(nb_tps)
    assert dir_nb == "NB"
    assert math.isclose(proj_nb[0].s_km, 10.0, abs_tol=0.05)
    assert math.isclose(proj_nb[-1].s_km, 0.0, abs_tol=0.05)


def test_segmentation_stops_and_moving_intervals():
    track = _make_straight_track(length_km=20.0, step_km=0.1)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    # Ride 0->6km, stop overnight 22:00->04:00 at 6km, then continue to 10km
    tps = [
        _make_trackpoint(40.0 - 0.0 * dlat_per_km, -106.0, _iso(21, 0, day=15)),
        _make_trackpoint(40.0 - 3.0 * dlat_per_km, -106.0, _iso(21, 15, day=15)),
        _make_trackpoint(40.0 - 6.0 * dlat_per_km, -106.0, _iso(21, 30, day=15)),
        _make_trackpoint(40.0 - 6.0 * dlat_per_km, -106.0, _iso(4, 0, day=16), stopped=True),
        _make_trackpoint(40.0 - 9.0 * dlat_per_km, -106.0, _iso(4, 15, day=16)),
        _make_trackpoint(40.0 - 12.0 * dlat_per_km, -106.0, _iso(4, 30, day=16)),
    ]
    proj, direction = idx.project_rider_trackpoints(tps)
    doc = {"slug": "test_rider", "name": "Test Rider", "year": 2025, "status": "FIN", "categories": ["Men"]}
    stops, intervals, summary = segment_rider(doc, proj, direction)
    assert summary is not None
    assert len(stops) == 1
    assert stops[0].is_overnight is True
    assert stops[0].duration_sec >= 6 * 3600
    assert len(intervals) == 4
    assert all(iv.speed_kmh > 8.0 for iv in intervals)


def test_physics_fit_detects_unridable_hike_a_bike_segment():
    # Track 0-12 km: 0-8 km flat paved, 8-12 km steep 10% grade unridable
    def ele(km: float) -> float:
        return 1500.0 if km <= 8.0 else 1500.0 + (km - 8.0) * 100.0

    track = _make_straight_track(length_km=12.0, step_km=0.1, ele_fn=ele)
    surfaces = [
        [0.0, 8.0, "secondary", "asphalt", "grade1"],
        [8.0, 12.0, "path", "dirt", "grade4"],
    ]
    bins = build_route_bins(track, surfaces, bin_size_km=1.0)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    all_intervals = []
    for r in range(6):
        # Fast on 0-8 (20 km/h), walking on 8-12 (3.2 km/h)
        tps = []
        t_min = 0
        for km in [0.0, 2.0, 4.0, 6.0, 8.0]:
            tps.append(_make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + t_min // 60, t_min % 60)))
            t_min += 6
        for km in [9.0, 10.0, 11.0, 12.0]:
            t_min += 19  # ~3.16 km/h
            tps.append(_make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + t_min // 60, t_min % 60)))
        proj, d = idx.project_rider_trackpoints(tps)
        _, ivs, _ = segment_rider({"slug": f"r{r}", "year": 2025, "status": "FIN"}, proj, d)
        all_intervals.extend(ivs)

    model, seg_file, p_base, _ = fit_empirical_physics(bins, all_intervals, bin_size_km=1.0)
    assert len(p_base) == 6
    assert len(seg_file["segments"]) == 12
    # Segment bin 9 (9-10 km) should show high hike-a-bike probability and slow floor
    hab_seg = seg_file["segments"][9]
    assert hab_seg[4] >= 0.8  # habProbAll
    assert hab_seg[6] is not None and hab_seg[6] < 4.5  # habFloorKmh
    assert model["effortByGrade"]


def test_climb_leaderboard_and_dbscan_clustering():
    track = _make_straight_track(length_km=15.0, step_km=0.1, ele_fn=lambda km: 1500.0 + km * 60.0)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    climbs = [{"id": "climb-1", "name": "Test Climb", "start_km": 2.0, "end_km": 7.0, "length_km": 5.0, "elevation_gain_m": 300.0, "is_iconic": True}]
    tracks = []
    for r, mins_per_km in enumerate([4.0, 5.0, 6.0]):
        tps = []
        t_min = 0
        for km in range(0, 11):
            tps.append(_make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + t_min // 60, t_min % 60)))
            t_min += int(mins_per_km)
        proj, d = idx.project_rider_trackpoints(tps)
        st, _, sm = segment_rider({"slug": f"r{r}", "name": f"Rider {r}", "year": 2025, "status": "FIN"}, proj, d)
        assert sm is not None
        tracks.append((sm, proj, st))

    lb = compute_climb_leaderboards(climbs, tracks)
    assert len(lb) == 1
    assert lb[0]["validAttempts"] == 3
    assert lb[0]["leaderboard"][0]["slug"] == "r0"
    assert 1150 <= lb[0]["leaderboard"][0]["durationSec"] <= 1250

    lb_split = compute_climb_leaderboards(climbs, tracks, top_n=1)
    assert len(lb_split[0]["leaderboard"]) == 1
    assert len(lb_split[0]["tailRanks"]) == 2
    assert lb_split[0]["tailRanks"][0][0] <= lb_split[0]["tailRanks"][1][0]

    # DBSCAN clusters 5 close points + 1 distant outlier
    lats = [40.0, 40.0005, 40.0008, 39.9999, 40.0003, 41.0]
    lons = [-106.0, -106.0003, -106.0002, -106.0005, -106.0001, -107.0]
    labels = dbscan_geo(lats, lons, eps_m=200.0, min_samples=5)
    assert len(set(labels[:5])) == 1 and labels[0] == 0
    assert labels[5] == -1


def test_hazards_nav_trap_and_reroute():
    track = _make_straight_track(length_km=20.0, step_km=0.1)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    poly_records = []
    # 5 riders across 2 years make a 600 m wrong-turn lollipop at km 5.0
    for i in range(5):
        lats = [40.0 - km * dlat_per_km for km in np.linspace(0, 5.0, 26)]
        lons = [-106.0] * 26
        # Go east 0.005 deg (~420 m) and back
        lats += [40.0 - 5.0 * dlat_per_km] * 5
        lons += [-105.999, -105.997, -105.995, -105.997, -105.999]
        lats += [40.0 - km * dlat_per_km for km in np.linspace(5.0, 12.0, 36)]
        lons += [-106.0] * 36
        poly_records.append((f"r{i}", 2024 + (i % 2), np.array(lats), np.array(lons)))

    hazards = build_hazards_dataset([], poly_records, idx, places=[], turns=[])
    assert len(hazards["navigationTraps"]) == 1
    assert hazards["navigationTraps"][0]["affectedRiders"] == 5
    assert abs(hazards["navigationTraps"][0]["routeKm"] - 5.0) < 0.5


def test_end_to_end_pipeline(tmp_path: Path):
    route_dir = tmp_path / "route"
    riders_dir = tmp_path / "riders" / "2025"
    out_dir = tmp_path / "out"
    route_dir.mkdir(parents=True)
    riders_dir.mkdir(parents=True)

    track = _make_straight_track(length_km=15.0, step_km=0.1)
    (route_dir / "route-track.json").write_text(json.dumps({"total_km": 15.0, "total_miles": 9.3, "points": track}))
    (route_dir / "surfaces.json").write_text(json.dumps([[0.0, 15.0, "secondary", "gravel", "grade2"]]))
    (route_dir / "climbs.json").write_text(json.dumps([]))
    (route_dir / "places.json").write_text(json.dumps([]))
    (route_dir / "water_access.json").write_text(json.dumps([]))
    (route_dir / "turns.json").write_text(json.dumps([]))

    dlat_per_km = 1.0 / 111.195
    for r in range(6):
        tps = [
            _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + i // 6, (i % 6) * 10))
            for i, km in enumerate(range(0, 15, 2))
        ]
        rider_doc = {
            "year": 2025,
            "slug": f"rider_{r}",
            "name": f"Rider {r}",
            "status": "FIN",
            "categories": ["Men", "Southbound"],
            "trackpoints": tps,
        }
        (riders_dir / f"rider_{r}.json").write_text(json.dumps(rider_doc))

    summary = build_empirical_datasets(route_dir, tmp_path / "riders", out_dir)
    assert summary["riders_processed"] == 6
    for fname in ["physics-model.json", "segments.json", "stops.json", "hazards.json", "cohorts.json", "climbs.json", "ghosts/index.json"]:
        assert (out_dir / fname).exists()


def test_climb_leaderboard_rejects_sag_step_and_empirical_crr_floor():
    track = _make_straight_track(length_km=15.0, step_km=0.1, ele_fn=lambda km: 1500.0 + km * 60.0)
    idx = CanonicalRouteIndex(track)
    dlat_per_km = 1.0 / 111.195

    climbs = [{
        "id": "climb-sag",
        "name": "SAG Test Climb",
        "start_km": 2.0,
        "end_km": 8.0,
        "length_km": 6.0,
        "elevation_gain_m": 360.0,
        "is_iconic": True,
    }]

    # Clean rider at ~15 km/h (4 min/km)
    clean_tps = [
        _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + (km * 4) // 60, (km * 4) % 60))
        for km in range(0, 11)
    ]
    proj_c, dir_c = idx.project_rider_trackpoints(clean_tps)
    st_c, _, sm_c = segment_rider({"slug": "clean", "name": "Clean", "year": 2025, "status": "FIN"}, proj_c, dir_c)
    assert sm_c is not None

    # SAG rider: slow then jumps 4 km in 3 min (80 km/h) mid-climb
    sag_times = [
        (0.0, 0), (2.0, 12), (3.0, 18), (7.0, 21), (8.0, 27), (10.0, 39)
    ]
    sag_tps = [
        _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + m // 60, m % 60))
        for km, m in sag_times
    ]
    proj_s, dir_s = idx.project_rider_trackpoints(sag_tps)
    st_s, _, sm_s = segment_rider({"slug": "sag", "name": "SAG", "year": 2025, "status": "FIN"}, proj_s, dir_s)
    assert sm_s is not None

    lb = compute_climb_leaderboards(climbs, [(sm_c, proj_c, st_c), (sm_s, proj_s, st_s)])
    assert len(lb) == 1
    assert [row["slug"] for row in lb[0]["leaderboard"]] == ["clean"]

    # Empirical Crr floor >= 0.0055 on paved and >= 0.70 * osm_crr on gravel/dirt
    surfaces = [
        [0.0, 7.0, "secondary", "asphalt", "grade1"],
        [7.0, 15.0, "track", "gravel", "grade2"],
    ]
    bins = build_route_bins(track, surfaces, bin_size_km=1.0)
    all_ivs = []
    for r in range(6):
        tps = [
            _make_trackpoint(40.0 - km * dlat_per_km, -106.0, _iso(8 + (km * 2) // 60, (km * 2) % 60))
            for km in range(0, 15, 2)
        ]
        proj, d = idx.project_rider_trackpoints(tps)
        _, ivs, _ = segment_rider({"slug": f"fast{r}", "year": 2025, "status": "FIN"}, proj, d)
        all_ivs.extend(ivs)

    _, seg_file, _, _ = fit_empirical_physics(bins, all_ivs, bin_size_km=1.0)
    for k, seg in enumerate(seg_file["segments"]):
        expected_floor = 0.0050 if bins[k].osm_crr < 0.008 else 0.0065
        assert seg[2] >= expected_floor - 1e-4
