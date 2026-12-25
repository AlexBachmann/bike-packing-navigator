"""Unit and integration tests for engine.zwift."""

from pathlib import Path
import xml.etree.ElementTree as ET

from engine.utils.io import atomic_write_json
from engine.zwift import (
    generate_route_zwift_workouts,
    normalize_ascii,
    select_big_passes,
)


def _is_ascii(value: str) -> bool:
    try:
        value.encode("ascii")
        return True
    except UnicodeEncodeError:
        return False


def test_normalize_ascii_replaces_unicode_punctuation():
    raw = "Crossing Creek \u2014 Koko\u2019s \u201cClaims\u201d \u2026 caf\u00e9"
    cleaned = normalize_ascii(raw)
    assert cleaned == 'Crossing Creek - Koko\'s "Claims" ... cafe'
    assert _is_ascii(cleaned)


def test_select_big_passes_filters_and_sorts():
    passes = [
        {"id": "p3", "name": "C", "route_km": 300.0, "is_iconic": False, "difficulty": "extreme"},
        {"id": "p1", "name": "A", "route_km": 100.0, "is_iconic": False, "difficulty": "moderate"},
        {"id": "p2", "name": "B", "route_km": 200.0, "is_iconic": True, "difficulty": "moderate"},
        {"id": "p4", "name": "D", "route_km": 150.0, "is_iconic": False, "difficulty": "difficult"},
    ]
    selected = select_big_passes(passes)
    assert [p["id"] for p in selected] == ["p4", "p2", "p3"]


def test_generate_route_zwift_workouts_synthetic(tmp_path: Path):
    route_dir = tmp_path / "route"
    out_dir = tmp_path / "out"

    # 12 km synthetic track: flat 0-4 km, steady climb 4-12 km (+560m)
    points = []
    for i in range(121):
        km = i * 0.1
        ele = 1000.0 if km <= 4.0 else 1000.0 + (km - 4.0) * 70.0
        points.append([49.0 + i * 0.001, -114.9, ele, km, km * 0.621371])

    atomic_write_json(route_dir / "route-track.json", {"points": points})
    atomic_write_json(
        route_dir / "surfaces.json",
        [
            [0.0, 6.0, "tertiary", "paved", "grade1"],
            [6.0, 12.0, "track", "gravel", "grade2"],
        ],
    )
    atomic_write_json(
        route_dir / "climbs.json",
        [
            {
                "id": "climb-1",
                "start_km": 4.0,
                "end_km": 12.0,
                "length_km": 8.0,
                "elevation_gain_m": 560.0,
                "trail_name": "Test FSR",
                "park_name": "Test Range",
            }
        ],
    )
    atomic_write_json(
        route_dir / "passes.json",
        [
            {
                "id": "synthetic-pass",
                "name": "Synthetic Pass",
                "route_km": 12.0,
                "elevation_m": 1560.0,
                "is_iconic": True,
                "difficulty": "difficult",
                "climb_id": "climb-1",
                "state": "BC",
                "notes": "Steady climb up Test FSR.",
            },
            {
                "id": "unlinked-pass",
                "name": "Unlinked Pass",
                "route_km": 12.0,
                "elevation_m": 1560.0,
                "is_iconic": False,
                "difficulty": "difficult",
                "climb_id": None,
                "state": "MT",
                "notes": "No explicit climb_id.",
            },
        ],
    )

    summaries = generate_route_zwift_workouts(
        route_dir=route_dir,
        output_dir=out_dir,
        warmup_km=2.0,
    )
    assert len(summaries) == 2

    for summary in summaries:
        assert summary.output_path.exists()
        assert abs((summary.climb_start_km - summary.warmup_start_km) - 2.0) < 0.05
        assert summary.climb_km >= 3.0
        assert summary.elevation_gain_m > 400.0

        xml_text = summary.output_path.read_text(encoding="utf-8")
        root = ET.fromstring(xml_text)
        name_text = root.findtext("name") or ""
        desc_text = root.findtext("description") or ""
        assert _is_ascii(name_text)
        assert _is_ascii(desc_text)
        assert "2.0 km approach warmup" in desc_text

        workout_children = list(root.find("workout"))
        assert workout_children[0].tag == "Warmup"
        assert workout_children[-1].tag == "Cooldown"
        steady_blocks = workout_children[1:-1]
        assert len(steady_blocks) >= 1
        assert all(el.tag == "SteadyState" for el in steady_blocks)
        for el in steady_blocks:
            dur = int(el.attrib["Duration"])
            pwr = float(el.attrib["Power"])
            assert dur >= 30
            assert 0.40 <= pwr <= 1.15
            for te in el.findall("textevent"):
                assert _is_ascii(te.attrib["message"])


def test_tour_divide_big_passes_generation(tmp_path: Path):
    td_dir = Path(__file__).resolve().parents[2] / "public" / "data" / "routes" / "tour-divide-2025"
    assert td_dir.exists()

    summaries = generate_route_zwift_workouts(
        route_dir=td_dir,
        output_dir=tmp_path,
        warmup_km=2.0,
    )

    ids = {s.pass_id for s in summaries}
    assert "galton-pass" in ids
    assert "elk-pass" in ids
    assert "crossing-creek-pass" in ids
    assert "whitefish-divide" in ids
    assert "lava-mountain-summit" in ids
    assert "pioneer-mountains-crest" in ids
    assert "indiana-pass" in ids
    assert len(summaries) == 30

    for s in summaries:
        assert s.climb_km >= 3.0
        assert s.elevation_gain_m > 0.0
        assert 300 <= s.warmup_duration_s <= 600
        assert s.total_duration_s <= 12600  # <= 3.5 hours per climb
        assert abs((s.climb_start_km - s.warmup_start_km) - 2.0) < 0.05

        root = ET.fromstring(s.output_path.read_text(encoding="utf-8"))
        blocks = list(root.find("workout"))
        assert blocks[0].tag == "Warmup"
        assert blocks[-1].tag == "Cooldown"
        steady = blocks[1:-1]
        assert len(steady) >= 1
        for el in steady:
            assert el.tag == "SteadyState"
            assert int(el.attrib["Duration"]) >= 30
            assert 0.40 <= float(el.attrib["Power"]) <= 1.15
            for te in el.findall("textevent"):
                assert _is_ascii(te.attrib["message"])


def test_cli_zwift_subcommand(tmp_path: Path):
    from engine.cli.main import main

    rc = main(
        [
            "zwift",
            "--route",
            "tour-divide-2025",
            "--output-dir",
            str(tmp_path),
            "--warmup-km",
            "2.0",
        ]
    )
    assert rc == 0
    zwo_files = sorted(tmp_path.glob("*.zwo"))
    assert len(zwo_files) == 30
    assert (tmp_path / "04_galton-pass.zwo").exists()

