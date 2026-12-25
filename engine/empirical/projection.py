"""Canonical route spatial index and monotonic Viterbi projection for rider telemetry."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import shapely
from shapely import STRtree

from .physics_core import haversine_m_vec

DEG_TO_RAD = math.pi / 180.0
M_PER_DEG_LAT = 111194.9266


@dataclass
class ProjectedPoint:
    point_num: Optional[int]
    ts_utc: float
    local_hour: float
    tz_offset_min: int
    lat: float
    lng: float
    s_km: float
    lateral_offset_m: float
    is_on_route: bool
    stopped: bool
    reported_route_mile: Optional[float]
    reported_elapsed_sec: Optional[int]


def parse_iso_timestamp(ts_str: Optional[str]) -> Tuple[Optional[float], float, int]:
    """Parse ISO-8601 timestamp string into (epoch_utc_sec, local_hour_float, tz_offset_min)."""
    if not ts_str:
        return None, 12.0, -360
    try:
        dt = datetime.fromisoformat(ts_str)
        if dt.tzinfo is not None:
            offset_sec = int(dt.utcoffset().total_seconds())  # type: ignore[union-attr]
            tz_offset_min = offset_sec // 60
            epoch = dt.astimezone(timezone.utc).timestamp()
        else:
            tz_offset_min = -360
            epoch = dt.replace(tzinfo=timezone.utc).timestamp()
        local_hour = dt.hour + dt.minute / 60.0 + dt.second / 3600.0
        return epoch, local_hour, tz_offset_min
    except Exception:
        return None, 12.0, -360


class CanonicalRouteIndex:
    """Fast STRtree-backed spatial index over a canonical route-track.json polyline."""

    def __init__(self, track_points: Sequence[Sequence[float]], on_route_threshold_m: float = 250.0) -> None:
        arr = np.asarray(track_points, dtype=np.float64)
        if arr.ndim != 2 or arr.shape[1] < 4:
            raise ValueError("track_points must be shape (N, >=4) with [lat, lon, ele, cum_km]")
        self.lats = arr[:, 0]
        self.lons = arr[:, 1]
        self.eles = arr[:, 2]
        self.cum_km = arr[:, 3]
        self.total_km = float(self.cum_km[-1]) if len(self.cum_km) else 0.0
        self.on_route_threshold_m = on_route_threshold_m

        self.geoms = shapely.points(self.lons, self.lats)
        self.tree = STRtree(self.geoms)

    def _refine_projection(self, lat: float, lng: float, idx: int) -> Tuple[float, float]:
        """Orthogonally project (lat, lng) onto adjacent segments [idx-1, idx] and [idx, idx+1]."""
        best_dist_m = float("inf")
        best_s_km = float(self.cum_km[idx])
        cos_lat = math.cos(lat * DEG_TO_RAD)

        n = len(self.lats)
        for seg_a, seg_b in ((idx - 1, idx), (idx, idx + 1)):
            if seg_a < 0 or seg_b >= n:
                continue
            lat1, lon1, s1 = float(self.lats[seg_a]), float(self.lons[seg_a]), float(self.cum_km[seg_a])
            lat2, lon2, s2 = float(self.lats[seg_b]), float(self.lons[seg_b]), float(self.cum_km[seg_b])

            dx = (lon2 - lon1) * cos_lat * M_PER_DEG_LAT
            dy = (lat2 - lat1) * M_PER_DEG_LAT
            px = (lng - lon1) * cos_lat * M_PER_DEG_LAT
            py = (lat - lat1) * M_PER_DEG_LAT
            seg_len2 = dx * dx + dy * dy
            if seg_len2 <= 1e-6:
                t = 0.0
                dist_m = math.hypot(px, py)
            else:
                t = max(0.0, min(1.0, (px * dx + py * dy) / seg_len2))
                cx = t * dx
                cy = t * dy
                dist_m = math.hypot(px - cx, py - cy)
            if dist_m < best_dist_m:
                best_dist_m = dist_m
                best_s_km = s1 + t * (s2 - s1)
        return best_s_km, best_dist_m

    def project_point_fast(self, lat: float, lng: float) -> Tuple[float, float]:
        """Project a single (lat, lng) onto the nearest route segment."""
        idx = int(self.tree.nearest(shapely.points(lng, lat)))
        return self._refine_projection(lat, lng, idx)

    def project_coords_fast(self, lats: np.ndarray, lons: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Vectorized nearest-route projection for large polyline arrays (returns s_km, offset_m)."""
        if len(lats) == 0:
            return np.empty(0, dtype=np.float64), np.empty(0, dtype=np.float64)
        pts = shapely.points(lons, lats)
        idxs = self.tree.nearest(pts)
        nearest_lats = self.lats[idxs]
        nearest_lons = self.lons[idxs]
        offsets = haversine_m_vec(lats, lons, nearest_lats, nearest_lons)
        s_km = self.cum_km[idxs].copy()
        return s_km, offsets

    def infer_direction(self, s_km_arr: np.ndarray, metadata_direction: Optional[str] = None) -> str:
        """Infer true travel direction ('SB' or 'NB') from projected route positions."""
        if len(s_km_arr) >= 5:
            diffs = np.diff(s_km_arr)
            # Ignore tiny GPS jitter < 50 m
            meaningful = diffs[np.abs(diffs) > 0.05]
            if len(meaningful) >= 3:
                pos = int(np.sum(meaningful > 0))
                neg = int(np.sum(meaningful < 0))
                if pos > neg * 1.15:
                    return "SB"
                if neg > pos * 1.15:
                    return "NB"
                return "SB" if float(s_km_arr[-1] - s_km_arr[0]) >= 0 else "NB"
        if metadata_direction:
            dl = metadata_direction.lower()
            if "north" in dl or dl == "nb":
                return "NB"
            if "south" in dl or dl == "sb":
                return "SB"
        return "SB"

    def _dedup_candidates(self, lat: float, lng: float, cand_idxs: np.ndarray, max_cands: int = 8) -> List[Tuple[float, float]]:
        """Refine candidates and keep only the closest vertex per 0.25 km route bucket."""
        if len(cand_idxs) == 0:
            return []
        cos_lat = math.cos(lat * DEG_TO_RAD)
        clats = self.lats[cand_idxs]
        clons = self.lons[cand_idxs]
        dx = (clons - lng) * cos_lat * M_PER_DEG_LAT
        dy = (clats - lat) * M_PER_DEG_LAT
        dists = np.hypot(dx, dy)
        order = np.argsort(dists)

        buckets: Dict[int, Tuple[int, float]] = {}
        for o in order:
            v_idx = int(cand_idxs[o])
            d_m = float(dists[o])
            b = int(self.cum_km[v_idx] * 4.0)  # 0.25 km bucket
            if b not in buckets or d_m < buckets[b][1]:
                buckets[b] = (v_idx, d_m)
                if len(buckets) >= max_cands * 2:
                    break

        top = sorted(buckets.values(), key=lambda x: x[1])[:max_cands]
        return [self._refine_projection(lat, lng, v_idx) for v_idx, _ in top]

    def project_rider_trackpoints(
        self,
        trackpoints: Sequence[Dict],
        metadata_direction: Optional[str] = None,
        search_radius_deg: float = 0.006,
        max_candidates: int = 6,
    ) -> Tuple[List[ProjectedPoint], str]:
        """Project a rider's timestamped trackpoints using monotonic Viterbi DP."""
        parsed: List[Tuple[float, float, float, float, int, Optional[int], bool, Optional[float], Optional[int]]] = []
        for p in trackpoints:
            lat = p.get("lat")
            lng = p.get("lng")
            if lat is None or lng is None:
                continue
            ts_utc, local_hr, tz_off = parse_iso_timestamp(p.get("timestamp"))
            if ts_utc is None:
                continue
            parsed.append(
                (
                    float(lat),
                    float(lng),
                    ts_utc,
                    local_hr,
                    tz_off,
                    p.get("point"),
                    bool(p.get("stopped", False)),
                    p.get("route_mile"),
                    p.get("elapsed_seconds"),
                )
            )

        if not parsed:
            return [], "SB"

        parsed.sort(key=lambda x: x[2])
        n = len(parsed)
        lats = np.array([x[0] for x in parsed], dtype=np.float64)
        lons = np.array([x[1] for x in parsed], dtype=np.float64)
        pts_geom = shapely.points(lons, lats)

        # Pass 1: vectorized nearest for fast direction inference and fallback candidate
        nearest_idxs = self.tree.nearest(pts_geom)
        raw_s = self.cum_km[nearest_idxs]
        raw_offsets = haversine_m_vec(lats, lons, self.lats[nearest_idxs], self.lons[nearest_idxs])
        direction = self.infer_direction(raw_s, metadata_direction)
        dir_sign = 1.0 if direction == "SB" else -1.0

        # Batch dwithin query for all points in one C call
        q_in, q_tree = self.tree.query(pts_geom, predicate="dwithin", distance=search_radius_deg)
        cand_lists: List[List[int]] = [[] for _ in range(n)]
        if len(q_in) > 0:
            for i_in, i_tr in zip(q_in.tolist(), q_tree.tolist()):
                cand_lists[i_in].append(i_tr)

        candidates: List[List[Tuple[float, float]]] = []
        for i in range(n):
            if cand_lists[i]:
                cands = self._dedup_candidates(
                    float(lats[i]),
                    float(lons[i]),
                    np.asarray(cand_lists[i], dtype=np.int64),
                    max_cands=max_candidates,
                )
            else:
                cands = [(float(raw_s[i]), float(raw_offsets[i]))]
            if not cands:
                cands = [(float(raw_s[i]), float(raw_offsets[i]))]
            candidates.append(cands)

        # Pass 2: Monotonic Viterbi DP (prevents switchbacks & town spurs from snapping wrong)
        dp_costs: List[List[float]] = []
        dp_prev: List[List[int]] = []

        dp_costs.append([off for _, off in candidates[0]])
        dp_prev.append([-1] * len(candidates[0]))

        for i in range(1, n):
            dt_hr = max(1.0 / 60.0, (parsed[i][2] - parsed[i - 1][2]) / 3600.0)
            max_plausible_km = max(50.0, dt_hr * 65.0)
            prev_cands = candidates[i - 1]
            prev_costs = dp_costs[i - 1]
            cur_cands = candidates[i]

            cur_costs = []
            cur_prev = []
            for s_cur, off_cur in cur_cands:
                best_cost = float("inf")
                best_j = 0
                for j, (s_prev, _off_prev) in enumerate(prev_cands):
                    ds = dir_sign * (s_cur - s_prev)
                    if ds >= -0.05:
                        trans = 0.0
                    elif ds >= -0.5:
                        trans = 60.0 * abs(ds)
                    else:
                        trans = 350.0 + 120.0 * min(20.0, abs(ds))
                    if abs(ds) > max_plausible_km:
                        trans += 600.0 + 20.0 * min(50.0, abs(ds) - max_plausible_km)
                    c = prev_costs[j] + trans + off_cur
                    if c < best_cost:
                        best_cost = c
                        best_j = j
                cur_costs.append(best_cost)
                cur_prev.append(best_j)
            dp_costs.append(cur_costs)
            dp_prev.append(cur_prev)

        # Backtrack best path
        chosen: List[Tuple[float, float]] = [(0.0, 0.0)] * n
        best_last = int(np.argmin(dp_costs[-1]))
        cur_k = best_last
        for i in range(n - 1, -1, -1):
            chosen[i] = candidates[i][cur_k]
            cur_k = dp_prev[i][cur_k]

        result: List[ProjectedPoint] = []
        for i, row in enumerate(parsed):
            s_km, off_m = chosen[i]
            result.append(
                ProjectedPoint(
                    point_num=row[5],
                    ts_utc=row[2],
                    local_hour=row[3],
                    tz_offset_min=row[4],
                    lat=row[0],
                    lng=row[1],
                    s_km=s_km,
                    lateral_offset_m=off_m,
                    is_on_route=off_m <= self.on_route_threshold_m,
                    stopped=row[6],
                    reported_route_mile=row[7],
                    reported_elapsed_sec=row[8],
                )
            )
        return result, direction
