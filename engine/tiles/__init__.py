"""
engine.tiles - Vector tile generation, math, and PMTiles v3 archive management.

PMTiles classes and exceptions are loaded lazily via __getattr__ so importing
`engine.tiles.math` works even in environments where `pmtiles` is not installed.
"""

from typing import Any

from engine.tiles.math import (
    TileCoord,
    TileRange,
    xyz_to_tms,
    tms_to_xyz,
    tile_to_quadkey,
    quadkey_to_tile,
    tile_to_tileid,
    tileid_to_tile,
    ground_resolution,
    map_scale,
    meters_to_tile_pixels,
    parent_tile,
    children_tiles,
    tile_neighbors,
    tiles_for_bbox_pyramid,
    tiles_for_corridor,
)

_PMTILES_EXPORTS = frozenset({
    "PMTilesError",
    "CorruptArchiveError",
    "TileNotFoundError",
    "ArchiveBuildError",
    "ExtractionError",
    "PMTilesHeader",
    "PMTilesMetadata",
    "SectionDefinition",
    "ArchiveStats",
    "PMTilesArchive",
    "PMTilesBuilder",
    "PMTilesCorridorExtractor",
    "PMTilesSectionSlicer",
})


def __getattr__(name: str) -> Any:
    if name in _PMTILES_EXPORTS:
        from engine.tiles import pmtiles as _pmtiles
        value = getattr(_pmtiles, name)
        globals()[name] = value
        return value
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def __dir__() -> list[str]:
    return sorted(list(globals().keys()) + list(_PMTILES_EXPORTS))


__all__ = [
    # Math & Coordinates
    "TileCoord",
    "TileRange",
    "xyz_to_tms",
    "tms_to_xyz",
    "tile_to_quadkey",
    "quadkey_to_tile",
    "tile_to_tileid",
    "tileid_to_tile",
    "ground_resolution",
    "map_scale",
    "meters_to_tile_pixels",
    "parent_tile",
    "children_tiles",
    "tile_neighbors",
    "tiles_for_bbox_pyramid",
    "tiles_for_corridor",
    # PMTiles Archives & Builder (lazily imported)
    "PMTilesError",
    "CorruptArchiveError",
    "TileNotFoundError",
    "ArchiveBuildError",
    "ExtractionError",
    "PMTilesHeader",
    "PMTilesMetadata",
    "SectionDefinition",
    "ArchiveStats",
    "PMTilesArchive",
    "PMTilesBuilder",
    "PMTilesCorridorExtractor",
    "PMTilesSectionSlicer",
]
