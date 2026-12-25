"""Generate static marketing atlas JSON datasets, GPX downloads, and prerender manifest."""

from __future__ import annotations

import math
import re
import shutil
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape as xml_escape

from engine.utils.io import atomic_write_json, read_json

# Preferred display order and clean URL slugs for supported routes.
ROUTE_SLUG_MAP: Dict[str, str] = {
    "tour-divide-2025": "tour-divide",
    "silk-road-mountain-race-2026": "silk-road-mountain-race",
    "atlas-mountain-race-2026": "atlas-mountain-race",
    "hellenic-mountain-race-2026": "hellenic-mountain-race",
    "highland-trail-550": "highland-trail-550",
    "colorado-trail": "colorado-trail",
    "arizona-trail-300": "arizona-trail-300",
}

ROUTE_ORDER: List[str] = list(ROUTE_SLUG_MAP.keys())

ROUTE_DISPLAY_OVERRIDES: Dict[str, Dict[str, str]] = {
    "tour-divide-2025": {
        "name": "Tour Divide",
        "shortName": "Tour Divide",
        "startLocation": "Banff, AB, Canada",
        "endLocation": "Antelope Wells, NM, USA",
        "badge": "TD2",
    },
    "silk-road-mountain-race-2026": {
        "name": "Silk Road Mountain Race",
        "shortName": "SRMR",
        "badge": "SRMR",
    },
    "atlas-mountain-race-2026": {
        "name": "Atlas Mountain Race",
        "shortName": "AMR",
        "badge": "AMR",
    },
    "hellenic-mountain-race-2026": {
        "name": "Hellenic Mountain Race",
        "shortName": "HMR",
        "badge": "HMR",
    },
    "highland-trail-550": {
        "name": "Highland Trail 550",
        "shortName": "Highland Trail",
        "badge": "HT550",
    },
    "colorado-trail": {
        "name": "The Colorado Trail",
        "shortName": "Colorado Trail",
        "badge": "CT",
    },
    "arizona-trail-300": {
        "name": "Arizona Trail 300",
        "shortName": "AZT 300",
        "badge": "AZT",
    },
}

EXCLUDED_TOWN_NAMES = {"", "backcountry", "unknown", "none", "n/a", "remote"}

PLACE_GROUP_MAP: Dict[str, str] = {
    "grocery": "grocery",
    "hotel": "lodging",
    "campground": "campground",
    "bike_shop": "bike_shop",
    "bike": "bike_shop",
    "food": "dining",
    "restaurant": "dining",
    "water": "water",
    "gas_station": "services",
    "pharmacy": "services",
    "laundromat": "services",
    "post_office": "services",
    "services": "services",
}

EXCLUDED_PLACE_CATEGORIES = {"town", "pass", "caution"}


def slugify(text: str, fallback: str = "item") -> str:
    """Convert any human name into a stable lowercase ASCII URL slug."""
    norm = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-z0-9]+", "-", norm.lower()).strip("-")
    return cleaned or fallback


def deduplicate_slug(base_slug: str, used: set[str]) -> str:
    """Ensure slug uniqueness within a route namespace."""
    candidate = base_slug
    idx = 2
    while candidate in used:
        candidate = f"{base_slug}-{idx}"
        idx += 1
    used.add(candidate)
    return candidate


def route_slug_for(route_id: str) -> str:
    return ROUTE_SLUG_MAP.get(route_id, slugify(route_id, "route"))


def _downsample_indices(n: int, max_points: int) -> List[int]:
    if n <= max_points or max_points <= 2:
        return list(range(n))
    step = (n - 1) / float(max_points - 1)
    idxs = [int(round(i * step)) for i in range(max_points)]
    idxs[0] = 0
    idxs[-1] = n - 1
    # Ensure strictly increasing indices
    out: List[int] = []
    prev = -1
    for i in idxs:
        if i > prev:
            out.append(i)
            prev = i
    return out


def _normalize_track_points(track_data: Dict[str, Any]) -> List[Tuple[float, float, float, float]]:
    """Return list of (lat, lon, ele_m, km) tuples."""
    raw = track_data.get("points", []) if isinstance(track_data, dict) else []
    out: List[Tuple[float, float, float, float]] = []
    for pt in raw:
        if not isinstance(pt, (list, tuple)) or len(pt) < 4:
            continue
        lat = float(pt[0])
        lon = float(pt[1])
        ele = float(pt[2] or 0.0)
        km = float(pt[3] or 0.0)
        out.append((lat, lon, ele, km))
    return out


def _compute_grade_pct(p0: Tuple[float, float, float, float], p1: Tuple[float, float, float, float]) -> float:
    dkm = p1[3] - p0[3]
    if dkm <= 0.005:
        return 0.0
    grade = (p1[2] - p0[2]) / (dkm * 1000.0) * 100.0
    return round(max(-35.0, min(35.0, grade)), 1)


def _slice_track_by_km(
    pts: Sequence[Tuple[float, float, float, float]],
    start_km: float,
    end_km: float,
    pad_km: float = 0.0,
) -> List[Tuple[float, float, float, float]]:
    lo = start_km - pad_km
    hi = end_km + pad_km
    sliced = [p for p in pts if lo <= p[3] <= hi]
    if len(sliced) >= 2:
        return sliced
    # Fallback: nearest 2 points around midpoint
    mid = 0.5 * (start_km + end_km)
    if not pts:
        return []
    nearest = sorted(pts, key=lambda p: abs(p[3] - mid))[:2]
    return sorted(nearest, key=lambda p: p[3])


def _hab_lookup_map(segments_data: Optional[Dict[str, Any]]) -> Dict[int, Tuple[float, float, Optional[float]]]:
    """Map integer 1 km bin index -> (habProbAll, habProbFast, habFloorKmh)."""
    if not segments_data:
        return {}
    out: Dict[int, Tuple[float, float, Optional[float]]] = {}
    for row in segments_data.get("segments", []):
        if not isinstance(row, list) or len(row) < 7:
            continue
        b_idx = int(math.floor(float(row[0]) + 1e-6))
        hab_all = float(row[4] or 0.0)
        hab_fast = float(row[5] or 0.0)
        hab_floor = float(row[6]) if row[6] is not None else None
        out[b_idx] = (hab_all, hab_fast, hab_floor)
    return out


def _is_hab_at_km(km: float, hab_map: Dict[int, Tuple[float, float, Optional[float]]]) -> bool:
    entry = hab_map.get(int(math.floor(km + 1e-6)))
    if not entry:
        return False
    return entry[0] >= 0.45


def _climb_hab_stats(
    start_km: float,
    end_km: float,
    hab_map: Dict[int, Tuple[float, float, Optional[float]]],
) -> Dict[str, Any]:
    if not hab_map:
        return {
            "hasHikeABike": False,
            "maxHabProbAll": 0.0,
            "maxHabProbFast": 0.0,
            "habFloorKmh": None,
            "habStartKm": None,
            "habEndKm": None,
        }
    lo = int(math.floor(start_km + 1e-6))
    hi = int(math.floor(end_km + 1e-6))
    max_all = 0.0
    max_fast = 0.0
    min_floor: Optional[float] = None
    hab_bins: List[int] = []
    for b in range(lo, hi + 1):
        entry = hab_map.get(b)
        if not entry:
            continue
        ha, hf, fl = entry
        if ha > max_all:
            max_all = ha
        if hf > max_fast:
            max_fast = hf
        if fl is not None and (min_floor is None or fl < min_floor):
            min_floor = fl
        if ha >= 0.45:
            hab_bins.append(b)
    return {
        "hasHikeABike": max_all >= 0.45,
        "maxHabProbAll": round(max_all * 100.0, 1),
        "maxHabProbFast": round(max_fast * 100.0, 1),
        "habFloorKmh": round(min_floor, 2) if min_floor is not None else None,
        "habStartKm": round(max(start_km, float(min(hab_bins))), 1) if hab_bins else None,
        "habEndKm": round(min(end_km, float(max(hab_bins) + 1)), 1) if hab_bins else None,
    }


def _write_gpx_from_track(
    pts: Sequence[Tuple[float, float, float, float]],
    out_path: Path,
    route_name: str,
    max_points: int = 8000,
) -> int:
    """Generate a valid GPX 1.1 file from route-track points."""
    idxs = _downsample_indices(len(pts), max_points)
    safe_name = xml_escape(route_name)
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="Bikepack Navigator" xmlns="http://www.topografix.com/GPX/1/1">',
        f"  <metadata><name>{safe_name}</name></metadata>",
        "  <trk>",
        f"    <name>{safe_name}</name>",
        "    <trkseg>",
    ]
    for i in idxs:
        lat, lon, ele, _km = pts[i]
        lines.append(f'      <trkpt lat="{lat:.6f}" lon="{lon:.6f}"><ele>{ele:.1f}</ele></trkpt>')
    lines.extend(["    </trkseg>", "  </trk>", "</gpx>", ""])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines), encoding="utf-8")
    return out_path.stat().st_size


def _copy_or_build_gpx(
    route_dir: Path,
    pts: Sequence[Tuple[float, float, float, float]],
    out_path: Path,
    route_name: str,
) -> int:
    src_gpx = route_dir / "route.gpx"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if src_gpx.exists() and src_gpx.stat().st_size > 0:
        shutil.copy2(src_gpx, out_path)
        return out_path.stat().st_size
    return _write_gpx_from_track(pts, out_path, route_name)


def _normalize_climb_category(raw_cat: Optional[str]) -> str:
    val = str(raw_cat or "").strip()
    if val in {"HC", "Cat 1", "Cat 2", "Cat 3", "Cat 4"}:
        return val
    return val or "Cat 4"


def _build_profile_samples(
    pts: Sequence[Tuple[float, float, float, float]],
    max_points: int,
    hab_map: Dict[int, Tuple[float, float, Optional[float]]],
) -> List[Dict[str, Any]]:
    if not pts:
        return []
    idxs = _downsample_indices(len(pts), max_points)
    out: List[Dict[str, Any]] = []
    for k, idx in enumerate(idxs):
        p = pts[idx]
        if k == 0 and len(idxs) > 1:
            grade = _compute_grade_pct(p, pts[idxs[1]])
        elif k > 0:
            grade = _compute_grade_pct(pts[idxs[k - 1]], p)
        else:
            grade = 0.0
        out.append(
            {
                "km": round(p[3], 2),
                "ele": round(p[2], 1),
                "gradePct": grade,
                "hab": _is_hab_at_km(p[3], hab_map),
            }
        )
    return out


def _build_track_samples(
    pts: Sequence[Tuple[float, float, float, float]],
    max_points: int,
) -> List[List[float]]:
    if not pts:
        return []
    idxs = _downsample_indices(len(pts), max_points)
    return [[round(pts[i][0], 5), round(pts[i][1], 5), round(pts[i][2], 1), round(pts[i][3], 2)] for i in idxs]


def _build_maps_url(name: str, lat: float, lon: float) -> str:
    return f"https://www.google.com/maps/search/?api=1&query={lat:.6f},{lon:.6f}"


def _format_ts_manifest(
    index_routes: Sequence[Dict[str, Any]],
    climb_params: Sequence[Tuple[str, str]],
    town_params: Sequence[Tuple[str, str]],
) -> str:
    lines = [
        "// Auto-generated by `python3 -m engine.cli.main marketing-atlas`. Do not edit manually.",
        "",
        "export interface AtlasManifestRoute {",
        "  readonly routeSlug: string;",
        "  readonly routeId: string;",
        "  readonly name: string;",
        "  readonly shortName: string;",
        "  readonly badge: string;",
        "  readonly climbCount: number;",
        "  readonly townCount: number;",
        "  readonly hasEmpirical: boolean;",
        "}",
        "",
        "export interface AtlasClimbPrerenderParam {",
        "  readonly routeSlug: string;",
        "  readonly climbSlug: string;",
        "}",
        "",
        "export interface AtlasTownPrerenderParam {",
        "  readonly routeSlug: string;",
        "  readonly townSlug: string;",
        "}",
        "",
        "export const ATLAS_ROUTES: readonly AtlasManifestRoute[] = [",
    ]
    for r in index_routes:
        lines.append(
            "  { "
            f"routeSlug: '{r['routeSlug']}', "
            f"routeId: '{r['routeId']}', "
            f"name: {repr(r['name'])}, "
            f"shortName: {repr(r['shortName'])}, "
            f"badge: {repr(r['badge'])}, "
            f"climbCount: {r['climbCount']}, "
            f"townCount: {r['townCount']}, "
            f"hasEmpirical: {'true' if r['hasEmpirical'] else 'false'} "
            "},"
        )
    lines.extend(["];", "", "export const ATLAS_PRERENDER_PARAMS = {"])
    route_list = ", ".join(f"'{r['routeSlug']}'" for r in index_routes)
    lines.append(f"  routes: [{route_list}] as readonly string[],")
    lines.append("  climbs: [")
    for rs, cs in climb_params:
        lines.append(f"    {{ routeSlug: '{rs}', climbSlug: '{cs}' }},")
    lines.append("  ] as readonly AtlasClimbPrerenderParam[],")
    lines.append("  towns: [")
    for rs, ts in town_params:
        lines.append(f"    {{ routeSlug: '{rs}', townSlug: '{ts}' }},")
    lines.append("  ] as readonly AtlasTownPrerenderParam[],")
    lines.extend(["} as const;", ""])
    return "\n".join(lines)


def build_marketing_atlas(
    project_root: Path,
    output_dir: Optional[Path] = None,
    manifest_ts_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Build static marketing atlas datasets for all routes in public/data/routes.json."""
    data_root = project_root / "public" / "data"
    out_dir = output_dir or (project_root / "projects" / "marketing" / "public" / "assets" / "atlas")
    ts_path = manifest_ts_path or (
        project_root / "projects" / "marketing" / "src" / "app" / "data" / "datasets" / "atlas-manifest.generated.ts"
    )

    # Clean previous generated atlas subtrees to avoid stale slugs
    for sub in ("routes", "climbs", "towns", "gpx"):
        p = out_dir / sub
        if p.exists():
            shutil.rmtree(p)
        p.mkdir(parents=True, exist_ok=True)

    routes_manifest = read_json(data_root / "routes.json")
    raw_routes: List[Dict[str, Any]] = routes_manifest.get("routes", [])
    order_index = {rid: idx for idx, rid in enumerate(ROUTE_ORDER)}
    ordered_routes = sorted(raw_routes, key=lambda r: (order_index.get(r["id"], 999), r["id"]))

    index_routes: List[Dict[str, Any]] = []
    climb_params: List[Tuple[str, str]] = []
    town_params: List[Tuple[str, str]] = []

    for route in ordered_routes:
        route_id = route["id"]
        route_slug = route_slug_for(route_id)
        route_dir = data_root / "routes" / route_id
        overrides = ROUTE_DISPLAY_OVERRIDES.get(route_id, {})

        name = overrides.get("name", route.get("name", route_id))
        short_name = overrides.get("shortName", route.get("shortName", name))
        badge = overrides.get("badge", route.get("badge", route_slug.upper()[:4]))
        start_loc = overrides.get("startLocation", route.get("startLocation", ""))
        end_loc = overrides.get("endLocation", route.get("endLocation", ""))
        distance_km = round(float(route.get("distanceKm") or route.get("totalDistanceKm") or 0.0), 1)
        elev_gain_m = int(round(float(route.get("elevationGainM") or route.get("elevationGainMeters") or 0.0)))
        highest_m = int(round(float(route.get("highestElevationMeters") or 0.0)))
        highest_point = str(route.get("highestPoint") or "").replace(" (Course High Point)", "")
        description = str(route.get("description") or "")
        iconic_checkpoints = list(route.get("iconicCheckpoints") or [])
        bounds = route.get("bounds") or []

        track_data = read_json(route_dir / "route-track.json")
        track_pts = _normalize_track_points(track_data)

        climbs_raw: List[Dict[str, Any]] = read_json(route_dir / "climbs.json") if (route_dir / "climbs.json").exists() else []
        places_raw: List[Dict[str, Any]] = read_json(route_dir / "places.json") if (route_dir / "places.json").exists() else []

        # Optional empirical telemetry
        emp_dir = route_dir / "empirical"
        emp_climbs_map: Dict[str, Dict[str, Any]] = {}
        emp_town_tax_map: Dict[str, Dict[str, Any]] = {}
        emp_physics: Optional[Dict[str, Any]] = None
        emp_segments: Optional[Dict[str, Any]] = None
        emp_hazards: Optional[Dict[str, Any]] = None
        emp_stops: Optional[Dict[str, Any]] = None
        has_empirical = (emp_dir / "climbs.json").exists()

        if has_empirical:
            emp_climbs_raw = read_json(emp_dir / "climbs.json")
            climb_list = emp_climbs_raw.get("climbs", emp_climbs_raw) if isinstance(emp_climbs_raw, dict) else emp_climbs_raw
            if isinstance(climb_list, list):
                for item in climb_list:
                    cid = str(item.get("climbId") or "")
                    if cid:
                        emp_climbs_map[cid] = item
            if (emp_dir / "physics-model.json").exists():
                emp_physics = read_json(emp_dir / "physics-model.json")
            if (emp_dir / "segments.json").exists():
                emp_segments = read_json(emp_dir / "segments.json")
            if (emp_dir / "hazards.json").exists():
                emp_hazards = read_json(emp_dir / "hazards.json")
            if (emp_dir / "stops.json").exists():
                emp_stops = read_json(emp_dir / "stops.json")
                for tt in emp_stops.get("townTax", []):
                    key = slugify(tt.get("placeName", ""), "")
                    if key:
                        emp_town_tax_map[key] = tt

        hab_map = _hab_lookup_map(emp_segments)

        # GPX output
        gpx_out = out_dir / "gpx" / f"{route_slug}.gpx"
        gpx_size_bytes = _copy_or_build_gpx(route_dir, track_pts, gpx_out, name)
        gpx_url = f"assets/atlas/gpx/{route_slug}.gpx"

        # Process climbs sorted along route
        climbs_sorted = sorted(
            climbs_raw,
            key=lambda c: (float(c.get("start_km", c.get("startKm", 0.0))), str(c.get("id", ""))),
        )
        used_climb_slugs: set[str] = set()
        climb_records: List[Dict[str, Any]] = []
        for c in climbs_sorted:
            cid = str(c.get("id", ""))
            cname = str(c.get("name") or cid or "Unnamed Climb")
            cslug = deduplicate_slug(slugify(cname, "climb"), used_climb_slugs)
            start_km = round(float(c.get("start_km", c.get("startKm", 0.0))), 2)
            end_km = round(float(c.get("end_km", c.get("endKm", start_km))), 2)
            len_km = round(float(c.get("length_km", c.get("lengthKm", max(0.0, end_km - start_km)))), 2)
            gain_m = int(round(float(c.get("elevation_gain_m", c.get("elevationGainMeters", 0.0)))))
            avg_grade = round(float(c.get("avg_grade", c.get("avgGradePercent", 0.0))), 1)
            max_grade = round(float(c.get("max_grade", c.get("maxGradePercent", 0.0))), 1)
            start_ele = int(round(float(c.get("start_ele_m", c.get("startElevationMeters", 0.0)))))
            summit_ele = int(round(float(c.get("summit_ele_m", c.get("summitElevationMeters", 0.0)))))
            category = _normalize_climb_category(c.get("category"))
            is_iconic = bool(c.get("is_iconic") or c.get("isIconic"))
            surface_summary = str(c.get("surface_summary") or c.get("surface") or "")
            hab_stats = _climb_hab_stats(start_km, end_km, hab_map)
            emp_c = emp_climbs_map.get(cid)
            lb = emp_c.get("leaderboard", []) if emp_c else []
            top = lb[0] if lb else None

            climb_records.append(
                {
                    "id": cid,
                    "slug": cslug,
                    "name": cname,
                    "category": category,
                    "startKm": start_km,
                    "endKm": end_km,
                    "lengthKm": len_km,
                    "elevationGainM": gain_m,
                    "avgGradePct": avg_grade,
                    "maxGradePct": max_grade,
                    "startEleM": start_ele,
                    "summitEleM": summit_ele,
                    "isIconic": is_iconic,
                    "surfaceSummary": surface_summary,
                    "parkName": str(c.get("park_name") or c.get("parkName") or ""),
                    "trailName": str(c.get("trail_name") or c.get("trailName") or ""),
                    "landmark": str(c.get("landmark") or ""),
                    "state": str(c.get("state") or ""),
                    "notes": str(c.get("notes") or ""),
                    "hab": hab_stats,
                    "hasLeaderboard": bool(lb),
                    "attemptCount": int(emp_c.get("validAttempts", 0)) if emp_c else 0,
                    "recordSec": int(top["durationSec"]) if top else None,
                    "recordRider": str(top["name"]) if top else None,
                    "recordYear": int(top["year"]) if top else None,
                    "emp": emp_c,
                }
            )

        # Write per-climb JSONs
        climb_dir_out = out_dir / "climbs" / route_slug
        climb_dir_out.mkdir(parents=True, exist_ok=True)
        route_climbs_summary: List[Dict[str, Any]] = []
        for idx, rec in enumerate(climb_records):
            sliced = _slice_track_by_km(track_pts, rec["startKm"], rec["endKm"], pad_km=0.5)
            prev_c = climb_records[idx - 1] if idx > 0 else None
            next_c = climb_records[idx + 1] if idx < len(climb_records) - 1 else None
            emp_c = rec["emp"]
            detail_payload = {
                "route": {
                    "routeSlug": route_slug,
                    "routeId": route_id,
                    "name": name,
                    "shortName": short_name,
                    "badge": badge,
                    "hasEmpirical": has_empirical,
                    "gpxUrl": gpx_url,
                },
                "climb": {
                    "id": rec["id"],
                    "slug": rec["slug"],
                    "name": rec["name"],
                    "category": rec["category"],
                    "startKm": rec["startKm"],
                    "endKm": rec["endKm"],
                    "lengthKm": rec["lengthKm"],
                    "elevationGainM": rec["elevationGainM"],
                    "avgGradePct": rec["avgGradePct"],
                    "maxGradePct": rec["maxGradePct"],
                    "startEleM": rec["startEleM"],
                    "summitEleM": rec["summitEleM"],
                    "isIconic": rec["isIconic"],
                    "surfaceSummary": rec["surfaceSummary"],
                    "parkName": rec["parkName"],
                    "trailName": rec["trailName"],
                    "landmark": rec["landmark"],
                    "state": rec["state"],
                    "notes": rec["notes"],
                    "hab": rec["hab"],
                },
                "profile": _build_profile_samples(sliced, 120, hab_map),
                "track": _build_track_samples(sliced, 140),
                "empirical": (
                    {
                        "validAttempts": int(emp_c.get("validAttempts", 0)),
                        "durationSecP10": emp_c.get("durationSecP10"),
                        "durationSecP50": emp_c.get("durationSecP50"),
                        "durationSecP90": emp_c.get("durationSecP90"),
                        "singlespeedP50Sec": emp_c.get("singlespeedP50Sec"),
                        "midClimbStopPct": emp_c.get("midClimbStopPct", 0.0),
                        "arrivalHourHistogram": emp_c.get("arrivalHourHistogram", [0] * 24),
                        "leaderboard": [
                            {**row, "category": str(row.get("category") or "Open")}
                            for row in emp_c.get("leaderboard", [])
                        ],
                        "sampleRiders": emp_physics.get("sampleRiders") if emp_physics else None,
                        "yearsCovered": emp_physics.get("yearsCovered") if emp_physics else None,
                    }
                    if emp_c
                    else None
                ),
                "prevClimb": {"slug": prev_c["slug"], "name": prev_c["name"], "category": prev_c["category"]} if prev_c else None,
                "nextClimb": {"slug": next_c["slug"], "name": next_c["name"], "category": next_c["category"]} if next_c else None,
            }
            atomic_write_json(climb_dir_out / f"{rec['slug']}.json", detail_payload)
            climb_params.append((route_slug, rec["slug"]))
            route_climbs_summary.append(
                {
                    "id": rec["id"],
                    "slug": rec["slug"],
                    "name": rec["name"],
                    "category": rec["category"],
                    "startKm": rec["startKm"],
                    "endKm": rec["endKm"],
                    "lengthKm": rec["lengthKm"],
                    "elevationGainM": rec["elevationGainM"],
                    "avgGradePct": rec["avgGradePct"],
                    "maxGradePct": rec["maxGradePct"],
                    "startEleM": rec["startEleM"],
                    "summitEleM": rec["summitEleM"],
                    "isIconic": rec["isIconic"],
                    "hasHikeABike": rec["hab"]["hasHikeABike"],
                    "maxHabProbAll": rec["hab"]["maxHabProbAll"],
                    "hasLeaderboard": rec["hasLeaderboard"],
                    "attemptCount": rec["attemptCount"],
                    "recordSec": rec["recordSec"],
                    "recordRider": rec["recordRider"],
                    "recordYear": rec["recordYear"],
                }
            )

        # Group places into real towns (use category=='town' markers as anchors too)
        town_anchors: Dict[str, Tuple[float, float, float]] = {}
        town_places: Dict[str, List[Dict[str, Any]]] = {}
        unassigned_pois: List[Dict[str, Any]] = []

        for pl in places_raw:
            raw_cat = str(pl.get("category") or "").strip().lower()
            town_name = str(pl.get("town") or "").strip()
            if raw_cat == "town":
                if town_name.lower() not in EXCLUDED_TOWN_NAMES:
                    loc = pl.get("location") if isinstance(pl.get("location"), dict) else {}
                    t_km = float(pl.get("route_km", 0.0) or 0.0)
                    t_lat = float(loc.get("lat", 0.0) or 0.0)
                    t_lon = float(loc.get("lon", 0.0) or 0.0)
                    town_anchors.setdefault(town_name, (t_km, t_lat, t_lon))
                    town_places.setdefault(town_name, [])
                continue
            if raw_cat in EXCLUDED_PLACE_CATEGORIES:
                continue
            if town_name.lower() in EXCLUDED_TOWN_NAMES:
                if raw_cat != "water":
                    unassigned_pois.append(pl)
                continue
            town_places.setdefault(town_name, []).append(pl)

        # Assign non-water POIs without a town label to the nearest town anchor within 15 km
        if unassigned_pois and town_anchors:
            anchor_items = list(town_anchors.items())
            for pl in unassigned_pois:
                p_km = float(pl.get("route_km", 0.0) or 0.0)
                best_name, (best_km, _lat, _lon) = min(anchor_items, key=lambda kv: abs(kv[1][0] - p_km))
                if abs(best_km - p_km) <= 15.0:
                    town_places[best_name].append(pl)

        used_town_slugs: set[str] = set()
        town_records: List[Dict[str, Any]] = []
        for town_name, items in town_places.items():
            anchor = town_anchors.get(town_name)
            kms = [float(p.get("route_km", 0.0) or 0.0) for p in items]
            lats = [float(p["location"]["lat"]) for p in items if isinstance(p.get("location"), dict) and "lat" in p["location"]]
            lons = [float(p["location"]["lon"]) for p in items if isinstance(p.get("location"), dict) and "lon" in p["location"]]
            route_km = round(sorted(kms)[len(kms) // 2], 1) if kms else round(anchor[0], 1) if anchor else 0.0
            lat = round(sum(lats) / len(lats), 5) if lats else round(anchor[1], 5) if anchor else 0.0
            lon = round(sum(lons) / len(lons), 5) if lons else round(anchor[2], 5) if anchor else 0.0
            counts: Counter[str] = Counter()
            norm_places: List[Dict[str, Any]] = []
            for p in items:
                raw_cat = str(p.get("category") or "other").strip().lower()
                group = PLACE_GROUP_MAP.get(raw_cat, "other")
                counts[group] += 1
                loc = p.get("location") if isinstance(p.get("location"), dict) else {}
                plat = float(loc.get("lat", lat))
                plon = float(loc.get("lon", lon))
                pname = str(p.get("name") or "Unknown Place")
                hours = p.get("opening_hours")
                hours_list = [str(h) for h in hours] if isinstance(hours, list) else []
                norm_places.append(
                    {
                        "id": str(p.get("id") or slugify(pname, "poi")),
                        "name": pname,
                        "group": group,
                        "rawCategory": raw_cat,
                        "type": str(p.get("type") or raw_cat),
                        "lat": round(plat, 6),
                        "lon": round(plon, 6),
                        "distanceToTrailKm": round(float(p.get("distance_to_trail_km") or 0.0), 2),
                        "routeKm": round(float(p.get("route_km") or route_km), 1),
                        "address": str(p.get("address") or ""),
                        "openingHours": hours_list,
                        "mapsUrl": _build_maps_url(pname, plat, plon),
                    }
                )
            norm_places.sort(key=lambda x: (x["distanceToTrailKm"], x["name"].lower()))
            town_records.append(
                {
                    "name": town_name,
                    "baseSlug": slugify(town_name, "town"),
                    "routeKm": route_km,
                    "lat": lat,
                    "lon": lon,
                    "poiCount": len(norm_places),
                    "categoryCounts": dict(counts),
                    "places": norm_places,
                }
            )

        # Sort towns north-to-south / start-to-finish along routeKm
        town_records.sort(key=lambda t: (t["routeKm"], t["name"].lower()))
        for t in town_records:
            t["slug"] = deduplicate_slug(t["baseSlug"], used_town_slugs)
            tt = emp_town_tax_map.get(t["baseSlug"]) or emp_town_tax_map.get(t["slug"])
            t["townTax"] = tt

        town_dir_out = out_dir / "towns" / route_slug
        town_dir_out.mkdir(parents=True, exist_ok=True)
        route_towns_summary: List[Dict[str, Any]] = []
        for idx, trec in enumerate(town_records):
            sliced = _slice_track_by_km(track_pts, trec["routeKm"], trec["routeKm"], pad_km=6.0)
            prev_t = town_records[idx - 1] if idx > 0 else None
            next_t = town_records[idx + 1] if idx < len(town_records) - 1 else None
            tt = trec["townTax"]
            detail_payload = {
                "route": {
                    "routeSlug": route_slug,
                    "routeId": route_id,
                    "name": name,
                    "shortName": short_name,
                    "badge": badge,
                    "hasEmpirical": has_empirical,
                    "gpxUrl": gpx_url,
                },
                "town": {
                    "name": trec["name"],
                    "slug": trec["slug"],
                    "routeKm": trec["routeKm"],
                    "lat": trec["lat"],
                    "lon": trec["lon"],
                    "poiCount": trec["poiCount"],
                    "categoryCounts": trec["categoryCounts"],
                    "townTax": tt,
                },
                "track": _build_track_samples(sliced, 100),
                "places": trec["places"],
                "prevTown": {"slug": prev_t["slug"], "name": prev_t["name"], "routeKm": prev_t["routeKm"]} if prev_t else None,
                "nextTown": {"slug": next_t["slug"], "name": next_t["name"], "routeKm": next_t["routeKm"]} if next_t else None,
            }
            atomic_write_json(town_dir_out / f"{trec['slug']}.json", detail_payload)
            town_params.append((route_slug, trec["slug"]))
            route_towns_summary.append(
                {
                    "name": trec["name"],
                    "slug": trec["slug"],
                    "routeKm": trec["routeKm"],
                    "lat": trec["lat"],
                    "lon": trec["lon"],
                    "poiCount": trec["poiCount"],
                    "categoryCounts": trec["categoryCounts"],
                    "stopRatePct": tt.get("stopRatePct") if tt else None,
                    "dwellMinutesP50": tt.get("dwellMinutesP50") if tt else None,
                    "dwellMinutesP25": tt.get("dwellMinutesP25") if tt else None,
                    "dwellMinutesP75": tt.get("dwellMinutesP75") if tt else None,
                }
            )

        # Route-level empirical summary
        emp_summary: Optional[Dict[str, Any]] = None
        if has_empirical:
            emp_summary = {
                "sampleRiders": int(emp_physics.get("sampleRiders", 0)) if emp_physics else 0,
                "yearsCovered": emp_physics.get("yearsCovered", [2016, 2026]) if emp_physics else [2016, 2026],
                "climbsWithLeaderboards": sum(1 for c in route_climbs_summary if c["hasLeaderboard"]),
                "navTrapCount": len(emp_hazards.get("navigationTraps", [])) if emp_hazards else 0,
                "bivvyClusterCount": len(emp_stops.get("bivvyClusters", [])) if emp_stops else 0,
            }

        # Write route JSON
        route_payload = {
            "routeSlug": route_slug,
            "routeId": route_id,
            "name": name,
            "shortName": short_name,
            "badge": badge,
            "startLocation": start_loc,
            "endLocation": end_loc,
            "description": description,
            "distanceKm": distance_km,
            "elevationGainM": elev_gain_m,
            "highestElevationM": highest_m,
            "highestPoint": highest_point,
            "iconicCheckpoints": iconic_checkpoints,
            "bounds": bounds,
            "gpxUrl": gpx_url,
            "gpxSizeBytes": gpx_size_bytes,
            "poiCount": len(places_raw),
            "climbCount": len(route_climbs_summary),
            "townCount": len(route_towns_summary),
            "hasEmpirical": has_empirical,
            "empiricalSummary": emp_summary,
            "track": _build_track_samples(track_pts, 450),
            "profile": _build_profile_samples(track_pts, 220, hab_map),
            "climbs": route_climbs_summary,
            "towns": route_towns_summary,
        }
        atomic_write_json(out_dir / "routes" / f"{route_slug}.json", route_payload)

        preview_idxs = _downsample_indices(len(track_pts), 80)
        preview_track = [[round(track_pts[i][0], 4), round(track_pts[i][1], 4)] for i in preview_idxs]
        index_routes.append(
            {
                "routeSlug": route_slug,
                "routeId": route_id,
                "name": name,
                "shortName": short_name,
                "badge": badge,
                "startLocation": start_loc,
                "endLocation": end_loc,
                "description": description,
                "distanceKm": distance_km,
                "elevationGainM": elev_gain_m,
                "highestElevationM": highest_m,
                "highestPoint": highest_point,
                "climbCount": len(route_climbs_summary),
                "townCount": len(route_towns_summary),
                "poiCount": len(places_raw),
                "gpxUrl": gpx_url,
                "gpxSizeBytes": gpx_size_bytes,
                "hasEmpirical": has_empirical,
                "empiricalSummary": emp_summary,
                "previewTrack": preview_track,
            }
        )

    atomic_write_json(
        out_dir / "index.json",
        {
            "version": 1,
            "routeCount": len(index_routes),
            "totalClimbs": len(climb_params),
            "totalTowns": len(town_params),
            "routes": index_routes,
        },
    )

    ts_path.parent.mkdir(parents=True, exist_ok=True)
    ts_path.write_text(_format_ts_manifest(index_routes, climb_params, town_params), encoding="utf-8")

    return {
        "routes": len(index_routes),
        "climbs": len(climb_params),
        "towns": len(town_params),
        "outputDir": str(out_dir),
        "manifestPath": str(ts_path),
    }
