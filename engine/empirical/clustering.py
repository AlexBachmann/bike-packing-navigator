"""Spatial clustering for bivvy spots, town dwell, hidden POIs, scratches, nav traps, and reroutes."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import LineString

from .physics_core import haversine_m, haversine_m_vec
from .projection import CanonicalRouteIndex
from .segmentation import RiderSummary, StopEpisode


def dbscan_geo(
    lats: Sequence[float],
    lons: Sequence[float],
    eps_m: float,
    min_samples: int,
) -> List[int]:
    """Pure shapely STRtree + exact Haversine DBSCAN returning cluster label per point (-1 = noise)."""
    n = len(lats)
    if n == 0:
        return []
    lat_arr = np.asarray(lats, dtype=np.float64)
    lon_arr = np.asarray(lons, dtype=np.float64)
    pts = shapely.points(lon_arr, lat_arr)
    tree = STRtree(pts)

    # Conservative degree radius (1 deg lat ~ 111 km; lon scaled at max |lat|)
    max_abs_lat = float(np.max(np.abs(lat_arr)))
    cos_min = max(0.2, math.cos(math.radians(max_abs_lat)))
    eps_deg = (eps_m / 111000.0) / cos_min * 1.15

    q_a, q_b = tree.query(pts, predicate="dwithin", distance=eps_deg)
    adj: List[List[int]] = [[] for _ in range(n)]
    if len(q_a) > 0:
        dists = haversine_m_vec(lat_arr[q_a], lon_arr[q_a], lat_arr[q_b], lon_arr[q_b])
        mask = dists <= eps_m
        for a, b in zip(q_a[mask].tolist(), q_b[mask].tolist()):
            adj[a].append(b)

    labels = [-1] * n
    visited = [False] * n
    cluster_id = 0

    for i in range(n):
        if visited[i]:
            continue
        visited[i] = True
        neighbors = adj[i]
        if len(neighbors) < min_samples:
            continue
        labels[i] = cluster_id
        queue = list(neighbors)
        qi = 0
        while qi < len(queue):
            nb = queue[qi]
            qi += 1
            if not visited[nb]:
                visited[nb] = True
                nb_nbs = adj[nb]
                if len(nb_nbs) >= min_samples:
                    queue.extend(nb_nbs)
            if labels[nb] == -1:
                labels[nb] = cluster_id
        cluster_id += 1
    return labels


def _extract_town_centers(places: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Collapse places.json into unique town centers with representative (lat, lon, route_km)."""
    grouped: Dict[str, List[Tuple[float, float, float]]] = defaultdict(list)
    for p in places:
        town = (p.get("town") or "").strip()
        if not town:
            continue
        loc = p.get("location") or {}
        lat = loc.get("lat")
        lon = loc.get("lon")
        rkm = p.get("route_km")
        if lat is None or lon is None or rkm is None:
            continue
        grouped[town].append((float(lat), float(lon), float(rkm)))

    towns: List[Dict[str, Any]] = []
    for name, pts in grouped.items():
        lats = [x[0] for x in pts]
        lons = [x[1] for x in pts]
        rkms = [x[2] for x in pts]
        towns.append(
            {
                "name": name,
                "lat": float(np.median(lats)),
                "lon": float(np.median(lons)),
                "routeKm": float(np.median(rkms)),
            }
        )
    towns.sort(key=lambda t: t["routeKm"])
    return towns


def _build_poi_tree(
    places: Sequence[Dict[str, Any]],
    water_access: Sequence[Dict[str, Any]],
) -> Tuple[Optional[STRtree], np.ndarray, np.ndarray]:
    lats: List[float] = []
    lons: List[float] = []
    for item in list(places) + list(water_access):
        loc = item.get("location") or {}
        lat = loc.get("lat")
        lon = loc.get("lon")
        if lat is None or lon is None:
            coords = item.get("coordinates")
            if isinstance(coords, list) and len(coords) >= 2:
                lat, lon = coords[0], coords[1]
        if lat is not None and lon is not None:
            lats.append(float(lat))
            lons.append(float(lon))
    if not lats:
        return None, np.empty(0), np.empty(0)
    la = np.asarray(lats, dtype=np.float64)
    lo = np.asarray(lons, dtype=np.float64)
    return STRtree(shapely.points(lo, la)), la, lo


def _nearest_town(towns: Sequence[Dict[str, Any]], lat: float, lon: float) -> Tuple[Optional[str], float]:
    if not towns:
        return None, float("inf")
    best_name = None
    best_m = float("inf")
    for t in towns:
        d = haversine_m(lat, lon, t["lat"], t["lon"])
        if d < best_m:
            best_m = d
            best_name = t["name"]
    return best_name, best_m


def build_stops_dataset(
    all_stops: Sequence[StopEpisode],
    summaries: Sequence[RiderSummary],
    places: Sequence[Dict[str, Any]],
    water_access: Sequence[Dict[str, Any]],
    route_index: CanonicalRouteIndex,
) -> Dict[str, Any]:
    """Compute bivvy clusters, Town Tax profiles, and hidden POI/water stop candidates."""
    towns = _extract_town_centers(places)
    poi_tree, poi_lats, poi_lons = _build_poi_tree(places, water_access)

    # 1. Bivvy & lodging clusters from overnight stops
    overnight = [s for s in all_stops if s.is_overnight]
    bivvy_clusters: List[Dict[str, Any]] = []
    if overnight:
        labels = dbscan_geo([s.lat for s in overnight], [s.lng for s in overnight], eps_m=300.0, min_samples=5)
        groups: Dict[int, List[StopEpisode]] = defaultdict(list)
        for s, lbl in zip(overnight, labels):
            if lbl >= 0:
                groups[lbl].append(s)
        for cid, grp in groups.items():
            uniq_riders = len({s.rider_slug for s in grp})
            if uniq_riders < 5:
                continue
            yrs_active = len({s.year for s in grp})
            clat = float(np.median([s.lat for s in grp]))
            clng = float(np.median([s.lng for s in grp]))
            s_km, _ = route_index.project_point_fast(clat, clng)
            t_name, t_dist_m = _nearest_town(towns, clat, clng)
            is_town = t_dist_m <= 3000.0
            hrs = [s.duration_sec / 3600.0 for s in grp]
            fast_hrs = [s.duration_sec / 3600.0 for s in grp if s.is_fast_rider]
            bivvy_clusters.append(
                {
                    "id": f"bivvy-{cid + 1}",
                    "lat": round(clat, 5),
                    "lng": round(clng, 5),
                    "routeKm": round(s_km, 2),
                    "kind": "town" if is_town else "wild_bivvy",
                    "nearestPlaceName": t_name if is_town else (t_name if t_dist_m <= 25000.0 else None),
                    "uniqueRiders": uniq_riders,
                    "yearsActive": yrs_active,
                    "sleepHoursP25": round(float(np.percentile(hrs, 25)), 2),
                    "sleepHoursP50": round(float(np.percentile(hrs, 50)), 2),
                    "sleepHoursP75": round(float(np.percentile(hrs, 75)), 2),
                    "fastRiderSleepP50": round(float(np.median(fast_hrs)), 2) if len(fast_hrs) >= 3 else None,
                }
            )
        bivvy_clusters.sort(key=lambda c: c["routeKm"])

    # 2. Town Tax profiles (15-180 min daytime stops + overnight wait trap)
    town_tax: List[Dict[str, Any]] = []
    if towns and summaries:
        for t in towns:
            t_lat, t_lon, t_km = t["lat"], t["lon"], t["routeKm"]
            # Approximate riders who actually passed this town
            passed_riders = {
                s.slug
                for s in summaries
                if (s.direction == "SB" and s.final_s_km >= t_km + 5.0)
                or (s.direction == "NB" and s.final_s_km <= t_km - 5.0)
            }
            if len(passed_riders) < 20:
                continue

            near_stops = [
                s
                for s in all_stops
                if abs(s.s_km - t_km) <= 6.0 and haversine_m(t_lat, t_lon, s.lat, s.lng) <= 3000.0
            ]
            day_stops = [s for s in near_stops if not s.is_overnight and 900.0 <= s.duration_sec <= 10800.0]
            if len(day_stops) < 5:
                continue
            stopped_riders = {s.rider_slug for s in day_stops} | {s.rider_slug for s in near_stops if s.is_overnight}
            stop_rate = min(100.0, 100.0 * len(stopped_riders & passed_riders) / len(passed_riders))
            dwell_min = [s.duration_sec / 60.0 for s in day_stops]

            arr_total = [0] * 24
            arr_overnight = [0] * 24
            for s in near_stops:
                if s.duration_sec < 900.0:
                    continue
                hr = int(s.arrival_local_hour) % 24
                arr_total[hr] += 1
                if s.is_overnight:
                    arr_overnight[hr] += 1
            trap_by_hr = [
                round(arr_overnight[h] / arr_total[h], 3) if arr_total[h] >= 3 else 0.0
                for h in range(24)
            ]

            town_tax.append(
                {
                    "placeName": t["name"],
                    "routeKm": round(t_km, 2),
                    "stopRatePct": round(stop_rate, 1),
                    "dwellMinutesP25": int(round(float(np.percentile(dwell_min, 25)))),
                    "dwellMinutesP50": int(round(float(np.percentile(dwell_min, 50)))),
                    "dwellMinutesP75": int(round(float(np.percentile(dwell_min, 75)))),
                    "overnightTrapByArrivalHour": trap_by_hr,
                }
            )
        town_tax.sort(key=lambda x: x["routeKm"])

    # 3. Hidden POI / water stop candidates (5-120 min daytime stops > 1 km from any known POI/water)
    hidden_candidates: List[Dict[str, Any]] = []
    day_short = [s for s in all_stops if not s.is_overnight and 300.0 <= s.duration_sec <= 7200.0]
    if day_short and poi_tree is not None:
        d_lats = np.array([s.lat for s in day_short], dtype=np.float64)
        d_lons = np.array([s.lng for s in day_short], dtype=np.float64)
        d_pts = shapely.points(d_lons, d_lats)
        nearest_poi_idx = poi_tree.nearest(d_pts)
        poi_dists_m = haversine_m_vec(d_lats, d_lons, poi_lats[nearest_poi_idx], poi_lons[nearest_poi_idx])
        remote_mask = poi_dists_m > 1000.0
        remote_stops = [s for s, m in zip(day_short, remote_mask) if m]
        remote_dists = poi_dists_m[remote_mask]

        if remote_stops:
            labels = dbscan_geo([s.lat for s in remote_stops], [s.lng for s in remote_stops], eps_m=150.0, min_samples=5)
            groups = defaultdict(list)
            dist_groups = defaultdict(list)
            for s, dm, lbl in zip(remote_stops, remote_dists.tolist(), labels):
                if lbl >= 0:
                    groups[lbl].append(s)
                    dist_groups[lbl].append(dm)
            for cid, grp in groups.items():
                uniq_riders = len({s.rider_slug for s in grp})
                yrs = len({s.year for s in grp})
                if uniq_riders < 5 or yrs < 2:
                    continue
                clat = float(np.median([s.lat for s in grp]))
                clng = float(np.median([s.lng for s in grp]))
                s_km, _ = route_index.project_point_fast(clat, clng)
                hidden_candidates.append(
                    {
                        "id": f"hidden-{cid + 1}",
                        "lat": round(clat, 5),
                        "lng": round(clng, 5),
                        "routeKm": round(s_km, 2),
                        "uniqueRiders": uniq_riders,
                        "yearsActive": yrs,
                        "medianDwellMinutes": int(round(float(np.median([s.duration_sec / 60.0 for s in grp])))),
                        "nearestKnownPoiKm": round(min(dist_groups[cid]) / 1000.0, 2),
                    }
                )
            hidden_candidates.sort(key=lambda c: -c["uniqueRiders"])

    return {
        "bivvyClusters": bivvy_clusters,
        "townTax": town_tax,
        "hiddenCandidates": hidden_candidates,
    }


def build_hazards_dataset(
    summaries: Sequence[RiderSummary],
    polyline_records: Sequence[Tuple[str, int, np.ndarray, np.ndarray]],
    route_index: CanonicalRouteIndex,
    places: Sequence[Dict[str, Any]],
    turns: Sequence[Dict[str, Any]],
    scratch_bin_km: float = 25.0,
) -> Dict[str, Any]:
    """Compute scratch density, navigation-trap backtracks, and historical reroutes.

    polyline_records: list of (rider_slug, year, lats_arr, lons_arr).
    """
    total_km = route_index.total_km
    n_bins = max(1, int(math.ceil(total_km / scratch_bin_km)))
    scratch_counts = [0] * n_bins
    towns = _extract_town_centers(places)

    # 1. Scratch density
    starters = len(summaries)
    for sm in summaries:
        if (sm.status or "").upper() != "SCR" or sm.point_count < 3:
            continue
        if sm.direction == "SB" and sm.final_s_km >= total_km - 30.0:
            continue
        if sm.direction == "NB" and sm.final_s_km <= 30.0:
            continue
        b_idx = max(0, min(n_bins - 1, int(sm.final_s_km / scratch_bin_km)))
        scratch_counts[b_idx] += 1

    # Peak hotspots (top 12 bins with >= 5 scratches)
    ranked_bins = sorted(enumerate(scratch_counts), key=lambda x: -x[1])
    scratch_hotspots: List[Dict[str, Any]] = []
    for b_idx, cnt in ranked_bins:
        if cnt < 5 or len(scratch_hotspots) >= 12:
            break
        mid_km = (b_idx + 0.5) * scratch_bin_km
        nearest_label = f"km {int(mid_km)}"
        if towns:
            closest_t = min(towns, key=lambda t: abs(t["routeKm"] - mid_km))
            if abs(closest_t["routeKm"] - mid_km) <= 45.0:
                nearest_label = closest_t["name"]
        scratch_hotspots.append(
            {
                "routeKm": round(mid_km, 1),
                "label": nearest_label,
                "scratchCount": cnt,
                "pctOfStarters": round(100.0 * cnt / max(1, starters), 2),
            }
        )
    scratch_hotspots.sort(key=lambda h: h["routeKm"])

    # 2. Detect polyline excursions -> nav traps (lollipops) & historical reroutes (bypasses)
    raw_traps: List[Tuple[str, int, float, float, float, float]] = []
    # (slug, year, exit_lat, exit_lon, exit_s_km, detour_m)
    reroute_groups: Dict[Tuple[int, int], List[Tuple[str, int, float, float, float, List[Tuple[float, float]]]]] = defaultdict(list)

    for slug, year, lats, lons in polyline_records:
        if len(lats) < 5:
            continue
        s_arr, off_arr = route_index.project_coords_fast(lats, lons)
        n = len(lats)
        i = 0
        while i < n:
            if off_arr[i] <= 150.0:
                i += 1
                continue
            start_i = max(0, i - 1)
            j = i
            max_off = float(off_arr[j])
            while j < n and off_arr[j] > 150.0:
                if off_arr[j] > max_off:
                    max_off = float(off_arr[j])
                j += 1
            end_i = min(n - 1, j)
            i = j + 1

            # Require excursion to both start and end reasonably near the route
            if off_arr[start_i] > 250.0 or off_arr[end_i] > 250.0:
                continue

            # Excursion path length
            if end_i <= start_i:
                continue
            seg_d = haversine_m_vec(
                lats[start_i:end_i], lons[start_i:end_i], lats[start_i + 1 : end_i + 1], lons[start_i + 1 : end_i + 1]
            )
            path_len_m = float(np.sum(seg_d))
            s_exit = float(s_arr[start_i])
            s_rejoin = float(s_arr[end_i])
            ds_km = abs(s_rejoin - s_exit)

            # Lollipop nav trap
            if 200.0 <= path_len_m <= 5000.0 and ds_km <= 0.30:
                # Ignore town spurs
                apex_idx = start_i + int(np.argmax(off_arr[start_i : end_i + 1]))
                _, t_dist_m = _nearest_town(towns, float(lats[apex_idx]), float(lons[apex_idx]))
                if t_dist_m > 1000.0:
                    raw_traps.append(
                        (slug, year, float(lats[start_i]), float(lons[start_i]), s_exit, path_len_m)
                    )
            # Historical reroute / bypass
            elif max_off > 300.0 and path_len_m > 2500.0 and ds_km >= 2.0:
                s0, s1 = sorted((s_exit, s_rejoin))
                key = (int(round(s0 / 3.0)), int(round(s1 / 3.0)))
                coords_lonlat = [(float(lons[k]), float(lats[k])) for k in range(start_i, end_i + 1)]
                reroute_groups[key].append((slug, year, s0, s1, path_len_m / 1000.0, coords_lonlat))

    # Build turn STRtree for linking traps
    turn_tree: Optional[STRtree] = None
    turn_lats = np.empty(0)
    turn_lons = np.empty(0)
    if turns:
        tl = []
        to = []
        for t in turns:
            c = t.get("coordinates")
            if isinstance(c, list) and len(c) >= 2:
                tl.append(float(c[0]))
                to.append(float(c[1]))
        if tl:
            turn_lats = np.asarray(tl, dtype=np.float64)
            turn_lons = np.asarray(to, dtype=np.float64)
            turn_tree = STRtree(shapely.points(turn_lons, turn_lats))

    navigation_traps: List[Dict[str, Any]] = []
    if raw_traps:
        labels = dbscan_geo([t[2] for t in raw_traps], [t[3] for t in raw_traps], eps_m=150.0, min_samples=4)
        t_groups: Dict[int, List[Tuple[str, int, float, float, float, float]]] = defaultdict(list)
        for tr, lbl in zip(raw_traps, labels):
            if lbl >= 0:
                t_groups[lbl].append(tr)
        for cid, grp in t_groups.items():
            uniq_riders = len({g[0] for g in grp})
            yrs = len({g[1] for g in grp})
            if uniq_riders < 4 or yrs < 2:
                continue
            clat = float(np.median([g[2] for g in grp]))
            clng = float(np.median([g[3] for g in grp]))
            rkm = float(np.median([g[4] for g in grp]))
            med_detour_m = float(np.median([g[5] for g in grp]))
            nearest_turn_idx: Optional[int] = None
            if turn_tree is not None:
                ti = int(turn_tree.nearest(shapely.points(clng, clat)))
                if haversine_m(clat, clng, float(turn_lats[ti]), float(turn_lons[ti])) <= 250.0:
                    nearest_turn_idx = ti
            # Approximate lost time assuming ~12 km/h (3.33 m/s) hesitant riding
            lost_sec = int(round(med_detour_m / 3.33))
            navigation_traps.append(
                {
                    "id": f"trap-{cid + 1}",
                    "routeKm": round(rkm, 2),
                    "lat": round(clat, 5),
                    "lng": round(clng, 5),
                    "nearestTurnIndex": nearest_turn_idx,
                    "affectedRiders": uniq_riders,
                    "yearsObserved": yrs,
                    "medianDetourMeters": int(round(med_detour_m)),
                    "medianLostSeconds": lost_sec,
                }
            )
        navigation_traps.sort(key=lambda x: -x["affectedRiders"])

    historical_reroutes: List[Dict[str, Any]] = []
    for idx, (_key, grp) in enumerate(sorted(reroute_groups.items())):
        uniq_riders = len({g[0] for g in grp})
        if uniq_riders < 5:
            continue
        years = sorted({g[1] for g in grp})
        s0 = float(np.median([g[2] for g in grp]))
        s1 = float(np.median([g[3] for g in grp]))
        med_len_km = float(np.median([g[4] for g in grp]))
        # Choose medoid path by length closest to median
        medoid = min(grp, key=lambda g: abs(g[4] - med_len_km))
        coords = medoid[5]
        if len(coords) >= 2:
            ls = LineString(coords).simplify(0.0005, preserve_topology=False)
            simp_coords = [[round(float(x), 5), round(float(y), 5)] for x, y in ls.coords]
        else:
            simp_coords = [[round(x, 5), round(y, 5)] for x, y in coords]
        if len(simp_coords) > 200:
            step = max(1, len(simp_coords) // 150)
            simp_coords = simp_coords[::step] + [simp_coords[-1]]
        historical_reroutes.append(
            {
                "id": f"reroute-{len(historical_reroutes) + 1}",
                "startKm": round(s0, 2),
                "endKm": round(s1, 2),
                "years": years,
                "riderCount": uniq_riders,
                "deltaKm": round(med_len_km - (s1 - s0), 2),
                "coordinates": simp_coords,
            }
        )
    historical_reroutes.sort(key=lambda r: -r["riderCount"])

    return {
        "scratchBinSizeKm": scratch_bin_km,
        "scratchCountsByBin": scratch_counts,
        "scratchHotspots": scratch_hotspots,
        "navigationTraps": navigation_traps,
        "historicalReroutes": historical_reroutes,
    }
