"""Segment rider trackpoints into stop episodes and clean moving intervals."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .physics_core import haversine_m, solar_elevation_deg
from .projection import ProjectedPoint


@dataclass
class StopEpisode:
    rider_slug: str
    year: int
    direction: str
    start_ts: float
    end_ts: float
    duration_sec: float
    arrival_local_hour: float
    lat: float
    lng: float
    s_km: float
    lateral_offset_m: float
    is_overnight: bool
    is_fast_rider: bool = False


@dataclass
class MovingInterval:
    rider_slug: str
    year: int
    direction: str
    start_s_km: float
    end_s_km: float
    mid_s_km: float
    delta_s_km: float
    dt_sec: float
    speed_kmh: float
    start_ts: float
    end_ts: float
    day_num: int
    cum_moving_hrs: float
    solar_alt_deg: float
    is_night: bool


@dataclass
class RiderSummary:
    slug: str
    name: str
    year: int
    direction: str
    status: Optional[str]
    category: Optional[str]
    categories: List[str]
    is_singlespeed: bool
    is_women: bool
    finish_seconds: Optional[float]
    start_ts: float
    end_ts: float
    final_s_km: float
    final_lat: float
    final_lng: float
    run_pct: Optional[float]
    moving_time_sec: float
    rest_time_sec: float
    point_count: int
    is_fast_rider: bool = False


def _overlaps_overnight_window(start_ts: float, end_ts: float, tz_offset_min: int) -> bool:
    """Return True if [start_ts, end_ts] overlaps local 21:00-06:00."""
    off_sec = tz_offset_min * 60
    # Sample every 30 min across the stop
    step = 1800.0
    t = start_ts
    while t <= end_ts + 1.0:
        local_sec = (t + off_sec) % 86400.0
        local_hr = local_sec / 3600.0
        if local_hr >= 21.0 or local_hr < 6.0:
            return True
        if t == end_ts:
            break
        t = min(end_ts, t + step)
    return False


def segment_rider(
    rider_doc: Dict[str, Any],
    projected: Sequence[ProjectedPoint],
    direction: str,
) -> Tuple[List[StopEpisode], List[MovingInterval], Optional[RiderSummary]]:
    """Split a projected rider track into merged stop episodes and clean moving intervals."""
    if not projected:
        return [], [], None

    slug = str(rider_doc.get("slug", ""))
    year = int(rider_doc.get("year", 0))
    name = str(rider_doc.get("name", slug))
    status = rider_doc.get("status")
    category = rider_doc.get("category")
    categories = list(rider_doc.get("categories") or [])
    cat_lower = " ".join(categories + ([category] if category else [])).lower()
    is_singlespeed = "singlespeed" in cat_lower or "single speed" in cat_lower or "ss" in [c.lower() for c in categories]
    is_women = "women" in cat_lower or "female" in cat_lower

    dir_sign = 1.0 if direction == "SB" else -1.0
    start_ts = projected[0].ts_utc
    end_ts = projected[-1].ts_utc

    raw_stops: List[Tuple[float, float, float, float, float, float, int]] = []
    # (start_ts, end_ts, lat, lng, s_km, offset_m, tz_offset_min)
    moving: List[MovingInterval] = []
    cum_moving_sec = 0.0
    cum_rest_sec = 0.0

    for i in range(1, len(projected)):
        p0 = projected[i - 1]
        p1 = projected[i]
        dt = p1.ts_utc - p0.ts_utc
        if dt <= 0:
            continue

        dist_haversine = haversine_m(p0.lat, p0.lng, p1.lat, p1.lng)
        ds_signed = dir_sign * (p1.s_km - p0.s_km)
        ds_abs = abs(p1.s_km - p0.s_km)
        route_speed_kmh = ds_abs / (dt / 3600.0)
        crow_speed_kmh = (dist_haversine / 1000.0) / (dt / 3600.0)

        is_stop = (
            (p1.stopped and dt >= 300.0)
            or (dist_haversine < 150.0 and dt >= 900.0)
            or (dt >= 1200.0 and route_speed_kmh < 2.5 and crow_speed_kmh < 2.5)
            or (dt >= 7200.0 and ds_abs < 5.0)
        )

        if is_stop:
            cum_rest_sec += dt
            raw_stops.append(
                (p0.ts_utc, p1.ts_utc, p1.lat, p1.lng, p1.s_km, p1.lateral_offset_m, p1.tz_offset_min)
            )
            continue

        # Telemetry outage (satellite blackout / 2016-2020 decimation)
        if dt > 2700.0:
            continue

        cum_moving_sec += dt

        # Clean moving interval requirements for fine-grained physics fitting
        if (
            p0.lateral_offset_m <= 300.0
            and p1.lateral_offset_m <= 300.0
            and 120.0 <= dt <= 2700.0
            and ds_signed >= 0.2
            and ds_signed <= 35.0
            and 1.2 <= route_speed_kmh <= 75.0
        ):
            mid_ts = 0.5 * (p0.ts_utc + p1.ts_utc)
            mid_lat = 0.5 * (p0.lat + p1.lat)
            mid_lng = 0.5 * (p0.lng + p1.lng)
            dt_utc = datetime.fromtimestamp(mid_ts, tz=timezone.utc)
            sol_alt = solar_elevation_deg(mid_lat, mid_lng, dt_utc)
            day_num = max(1, int((mid_ts - start_ts) / 86400.0) + 1)
            moving.append(
                MovingInterval(
                    rider_slug=slug,
                    year=year,
                    direction=direction,
                    start_s_km=p0.s_km,
                    end_s_km=p1.s_km,
                    mid_s_km=0.5 * (p0.s_km + p1.s_km),
                    delta_s_km=ds_signed,
                    dt_sec=dt,
                    speed_kmh=route_speed_kmh,
                    start_ts=p0.ts_utc,
                    end_ts=p1.ts_utc,
                    day_num=day_num,
                    cum_moving_hrs=cum_moving_sec / 3600.0,
                    solar_alt_deg=sol_alt,
                    is_night=sol_alt < -6.0,
                )
            )

    # Merge consecutive stops within 500 m and gap < 1200 s
    stops: List[StopEpisode] = []
    if raw_stops:
        cur = list(raw_stops[0])
        pts_in_stop = [(cur[2], cur[3], cur[4], cur[5])]
        for st_ts, en_ts, lat, lng, s_km, off_m, tz_off in raw_stops[1:]:
            gap = st_ts - cur[1]
            dist = haversine_m(cur[2], cur[3], lat, lng)
            if gap <= 1200.0 and dist <= 500.0:
                cur[1] = max(cur[1], en_ts)
                pts_in_stop.append((lat, lng, s_km, off_m))
                cur[2] = sum(x[0] for x in pts_in_stop) / len(pts_in_stop)
                cur[3] = sum(x[1] for x in pts_in_stop) / len(pts_in_stop)
                cur[4] = sum(x[2] for x in pts_in_stop) / len(pts_in_stop)
                cur[5] = sum(x[3] for x in pts_in_stop) / len(pts_in_stop)
            else:
                dur = cur[1] - cur[0]
                arr_hr = ((cur[0] + cur[6] * 60.0) % 86400.0) / 3600.0
                is_on = dur >= 10800.0 and _overlaps_overnight_window(cur[0], cur[1], cur[6])
                stops.append(
                    StopEpisode(
                        rider_slug=slug,
                        year=year,
                        direction=direction,
                        start_ts=cur[0],
                        end_ts=cur[1],
                        duration_sec=dur,
                        arrival_local_hour=arr_hr,
                        lat=cur[2],
                        lng=cur[3],
                        s_km=cur[4],
                        lateral_offset_m=cur[5],
                        is_overnight=is_on,
                    )
                )
                cur = [st_ts, en_ts, lat, lng, s_km, off_m, tz_off]
                pts_in_stop = [(lat, lng, s_km, off_m)]
        dur = cur[1] - cur[0]
        arr_hr = ((cur[0] + cur[6] * 60.0) % 86400.0) / 3600.0
        is_on = dur >= 10800.0 and _overlaps_overnight_window(cur[0], cur[1], cur[6])
        stops.append(
            StopEpisode(
                rider_slug=slug,
                year=year,
                direction=direction,
                start_ts=cur[0],
                end_ts=cur[1],
                duration_sec=dur,
                arrival_local_hour=arr_hr,
                lat=cur[2],
                lng=cur[3],
                s_km=cur[4],
                lateral_offset_m=cur[5],
                is_overnight=is_on,
            )
        )

    # Derive finish_seconds & run_pct from official stats if available, else track elapsed
    finish_seconds: Optional[float] = None
    run_pct: Optional[float] = None
    stats = rider_doc.get("stats") or {}
    if isinstance(stats, dict):
        if stats.get("run_pct") is not None:
            run_pct = float(stats["run_pct"])
        if status == "FIN" and stats.get("total_time_seconds"):
            finish_seconds = float(stats["total_time_seconds"])

    if status == "FIN" and finish_seconds is None:
        # Prefer last point's elapsed_seconds if present, else span
        last_el = projected[-1].reported_elapsed_sec
        if last_el and last_el > 3600:
            finish_seconds = float(last_el)
        elif end_ts > start_ts + 3600:
            finish_seconds = float(end_ts - start_ts)

    if run_pct is None and (cum_moving_sec + cum_rest_sec) > 0:
        run_pct = round(100.0 * cum_moving_sec / (cum_moving_sec + cum_rest_sec), 1)

    summary = RiderSummary(
        slug=slug,
        name=name,
        year=year,
        direction=direction,
        status=status,
        category=category,
        categories=categories,
        is_singlespeed=is_singlespeed,
        is_women=is_women,
        finish_seconds=finish_seconds,
        start_ts=start_ts,
        end_ts=end_ts,
        final_s_km=projected[-1].s_km,
        final_lat=projected[-1].lat,
        final_lng=projected[-1].lng,
        run_pct=run_pct,
        moving_time_sec=cum_moving_sec,
        rest_time_sec=cum_rest_sec,
        point_count=len(projected),
    )
    return stops, moving, summary
