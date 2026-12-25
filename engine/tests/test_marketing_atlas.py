"""Unit tests for the marketing atlas static data generator."""

from __future__ import annotations

import json
from pathlib import Path

from engine.marketing_atlas import (
    build_marketing_atlas,
    deduplicate_slug,
    route_slug_for,
    slugify,
)


def test_slugify_and_deduplicate():
    assert slugify("Crossing Creek Pass (Koko Claims)") == "crossing-creek-pass-koko-claims"
    assert slugify("Café de la Montagne") == "cafe-de-la-montagne"
    used: set[str] = set()
    assert deduplicate_slug("south-pass", used) == "south-pass"
    assert deduplicate_slug("south-pass", used) == "south-pass-2"
    assert deduplicate_slug("south-pass", used) == "south-pass-3"
    assert route_slug_for("tour-divide-2025") == "tour-divide"


def test_build_marketing_atlas_fixture(tmp_path: Path):
    data_root = tmp_path / "public" / "data"
    route_dir = data_root / "routes" / "demo-route"
    emp_dir = route_dir / "empirical"
    emp_dir.mkdir(parents=True)

    (data_root / "routes.json").write_text(
        json.dumps(
            {
                "routes": [
                    {
                        "id": "demo-route",
                        "name": "Demo Route",
                        "shortName": "Demo",
                        "badge": "DM",
                        "startLocation": "Alpha",
                        "endLocation": "Beta",
                        "distanceKm": 100.0,
                        "elevationGainM": 2000,
                        "highestElevationMeters": 1800,
                        "highestPoint": "High Pass",
                        "description": "Test route",
                        "bounds": [[49.0, -115.0], [50.0, -114.0]],
                    }
                ]
            }
        )
    )
    (route_dir / "route-track.json").write_text(
        json.dumps(
            {
                "points": [
                    [49.0, -115.0, 1000.0, 0.0, 0.0],
                    [49.2, -114.8, 1200.0, 10.0, 6.2],
                    [49.4, -114.6, 1800.0, 20.0, 12.4],
                    [49.6, -114.4, 1100.0, 50.0, 31.1],
                ]
            }
        )
    )
    (route_dir / "climbs.json").write_text(
        json.dumps(
            [
                {
                    "id": "climb-1",
                    "name": "Steep Pass",
                    "start_km": 10.0,
                    "end_km": 20.0,
                    "length_km": 10.0,
                    "elevation_gain_m": 600,
                    "avg_grade": 6.0,
                    "max_grade": 18.0,
                    "category": "Cat 1",
                    "start_ele_m": 1200,
                    "summit_ele_m": 1800,
                    "is_iconic": True,
                },
                {
                    "id": "climb-2",
                    "name": "Steep Pass",
                    "start_km": 25.0,
                    "end_km": 30.0,
                    "length_km": 5.0,
                    "elevation_gain_m": 300,
                    "avg_grade": 6.0,
                    "max_grade": 12.0,
                    "category": "Cat 2",
                    "start_ele_m": 1200,
                    "summit_ele_m": 1500,
                    "is_iconic": False,
                },
            ]
        )
    )
    (route_dir / "places.json").write_text(
        json.dumps(
            [
                {
                    "id": "p1",
                    "name": "Valley Grocer",
                    "category": "grocery",
                    "town": "Fernie",
                    "location": {"lat": 49.5, "lon": -114.5},
                    "distance_to_trail_km": 0.2,
                    "route_km": 48.0,
                },
                {
                    "id": "p2",
                    "name": "Remote Spring",
                    "category": "water",
                    "town": "Backcountry",
                    "location": {"lat": 49.1, "lon": -114.9},
                    "distance_to_trail_km": 0.1,
                    "route_km": 5.0,
                },
            ]
        )
    )
    (emp_dir / "physics-model.json").write_text(json.dumps({"sampleRiders": 42, "yearsCovered": [2020, 2026]}))
    (emp_dir / "segments.json").write_text(
        json.dumps({"binSizeKm": 1.0, "segments": [[18.0, 19.0, 0.02, 0.5, 0.9, 0.85, 2.3, None, 0.4, None, 50]]})
    )
    (emp_dir / "climbs.json").write_text(
        json.dumps(
            [
                {
                    "climbId": "climb-1",
                    "validAttempts": 50,
                    "durationSecP10": 3000,
                    "durationSecP50": 4200,
                    "durationSecP90": 6000,
                    "singlespeedP50Sec": 4500,
                    "midClimbStopPct": 12.5,
                    "arrivalHourHistogram": [0] * 24,
                    "leaderboard": [
                        {
                            "rank": 1,
                            "name": "Rider One",
                            "slug": "rider-one",
                            "year": 2025,
                            "category": "Men",
                            "durationSec": 2800,
                            "avgSpeedKmh": 12.8,
                            "vamMetersPerHour": 771,
                            "uncertaintySec": 60,
                        }
                    ],
                }
            ]
        )
    )
    (emp_dir / "stops.json").write_text(
        json.dumps(
            {
                "bivvyClusters": [],
                "townTax": [{"placeName": "Fernie", "routeKm": 48.0, "stopRatePct": 70.0, "dwellMinutesP25": 30, "dwellMinutesP50": 50, "dwellMinutesP75": 70, "overnightTrapByArrivalHour": [0.0] * 24}],
                "hiddenCandidates": [],
            }
        )
    )
    (emp_dir / "hazards.json").write_text(json.dumps({"navigationTraps": []}))

    out_dir = tmp_path / "atlas"
    ts_path = tmp_path / "manifest.ts"
    summary = build_marketing_atlas(tmp_path, output_dir=out_dir, manifest_ts_path=ts_path)

    assert summary["routes"] == 1
    assert summary["climbs"] == 2
    assert summary["towns"] == 1  # Backcountry excluded

    assert (out_dir / "gpx" / "demo-route.gpx").exists()
    gpx_text = (out_dir / "gpx" / "demo-route.gpx").read_text()
    assert "<gpx version=\"1.1\"" in gpx_text and "<trkpt " in gpx_text

    c1 = json.loads((out_dir / "climbs" / "demo-route" / "steep-pass.json").read_text())
    assert c1["climb"]["hab"]["hasHikeABike"] is True
    assert c1["empirical"]["leaderboard"][0]["name"] == "Rider One"
    assert c1["nextClimb"]["slug"] == "steep-pass-2"

    t1 = json.loads((out_dir / "towns" / "demo-route" / "fernie.json").read_text())
    assert t1["town"]["townTax"]["stopRatePct"] == 70.0
    assert t1["places"][0]["group"] == "grocery"

    manifest = ts_path.read_text()
    assert "ATLAS_ROUTES" in manifest
    assert "steep-pass-2" in manifest
    assert "fernie" in manifest
