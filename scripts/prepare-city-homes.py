#!/usr/bin/env python3
"""Build the city housing and walking-distance archive.

Run with Python 3.12 and Shapely 2.1.2. The route-table stage uses Node 22+.

    python scripts/prepare-city-homes.py Espoo-GIS-Rakennukset.gml
    node --test tests/city-homes.test.mjs

The input is the full City of Espoo GIS:Rakennukset WFS 1.1.0 response in GML2.
The source URL and SHA-256 digest, acquisition timestamp, thematic filter,
register counts, graph version, service catalogue hash and licences travel
inside the output header. For exact reproduction of the 2026-11-27 edition,
the archived GML SHA-256 is
0c71d2954a0b3a4a77dc67e65c6ec603c372072906e4cd03b6a0d026d7ec4dfb.
The City's WFS endpoint advances as the register is updated.

ABI ECHOM1 stores a padded UTF-8 JSON header preceded by an eight-byte magic
and a four-byte little-endian header length. The column-major signed Int32
payload contains x/y offsets in mm, registered units, graph node, connector
length in mm, one walking distance and one service index per catalogue category.
Missing numeric values use -1. Source building IDs follow as newline-delimited
UTF-8 strings. Source order is preserved. Sparse mapped endpoint paths are
stored in the JSON header; regenerate them with prepare-home-access.py.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET

from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[1]
RESIDENTIAL = {"0110", "0111", "0112", "0120", "0121", "0130", "0140"}
SOURCE = "https://kartat.espoo.fi/teklaogcweb/wfs.ashx?SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=GIS%3ARakennukset&OUTPUTFORMAT=GML2"


def coordinate_parts(geometry):
    if not geometry.get("srsName", "").endswith("#3879"):
        raise ValueError("Expected GML coordinates in EPSG:3879.")
    rings = []
    for elem in geometry.findall(".//{*}coordinates"):
        points = [tuple(map(float, pair.split(",")[:2])) for pair in elem.text.split()]
        if not points or any(
            len(p) != 2 or not all(map(math.isfinite, p)) for p in points
        ):
            raise ValueError("Invalid coordinate in the municipal building archive.")
        rings.append(points)
    if geometry.tag.endswith("}Point") and len(rings) == 1 and len(rings[0]) == 1:
        return rings[0][0], "point"
    if geometry.tag.endswith("}Polygon") and rings:
        polygon = Polygon(rings[0], rings[1:])
        if polygon.is_empty or polygon.area <= 0:
            raise ValueError("Empty residential polygon in municipal archive.")
        return polygon.representative_point().coords[0], "polygon"
    raise ValueError(f"Unsupported residential geometry {geometry.tag}")


def read_homes(source):
    homes = []
    ids = set()
    stats = dict(
        sourceFeatures=0,
        residentialFeatures=0,
        zeroWeightHomes=0,
        missingWeightHomes=0,
        pointOrigins=0,
        polygonOrigins=0,
        generatedIds=0,
    )
    timestamp = None
    for _, item in ET.iterparse(source, events=["end"]):
        if item.tag.endswith("}FeatureCollection"):
            timestamp = item.get("timeStamp")
            if not timestamp or stats["sourceFeatures"] != int(
                item.get("numberOfFeatures", "-1")
            ):
                raise ValueError("Incomplete or undated Espoo WFS response.")
        if not item.tag.endswith("}featureMember"):
            continue
        feature = item[0]
        stats["sourceFeatures"] += 1
        if feature.findtext("{*}KAYTTOTARKOITUS_KOODI") in RESIDENTIAL:
            stats["residentialFeatures"] += 1
            weight = feature.findtext("{*}HUONEISTOT")
            if weight is None or not weight.strip():
                stats["missingWeightHomes"] += 1
            else:
                units = float(weight)
                if not units.is_integer() or units < 0:
                    raise ValueError(
                        "Malformed HUONEISTOT value in a residential record."
                    )
                if units == 0:
                    stats["zeroWeightHomes"] += 1
                else:
                    geometry = feature.find("{*}Geometry")[0]
                    xy, kind = coordinate_parts(geometry)
                    stats[kind + "Origins"] += 1
                    identifier = feature.findtext("{*}PYSYVARAKENNUSTUNNUS")
                    if not identifier:
                        identifier = (
                            "geom-"
                            + hashlib.sha256(ET.tostring(geometry)).hexdigest()[:24]
                        )
                        stats["generatedIds"] += 1
                    if identifier in ids or "\n" in identifier:
                        raise ValueError("Nonunique residential identifier.")
                    ids.add(identifier)
                    homes.append(
                        [identifier, round(xy[0], 3), round(xy[1], 3), int(units)]
                    )
        item.clear()
    if not timestamp or not homes:
        raise ValueError("Expected a complete nonempty Espoo city building collection.")
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    metadata = {
        **stats,
        "sourceTimestamp": timestamp,
        "sourceSha256": digest,
        "sourceUrl": SOURCE,
        "residentialUseCodes": sorted(RESIDENTIAL),
    }
    return {"homes": homes, "metadata": metadata}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "gml",
        type=Path,
        help="Archived full-city GIS:Rakennukset WFS 1.1.0 GML2 response",
    )
    parser.add_argument(
        "--graph", type=Path, default=ROOT / "public/atlas/espoo-walk.bin.gz"
    )
    parser.add_argument(
        "--services", type=Path, default=ROOT / "public/atlas/espoo-services.json"
    )
    parser.add_argument(
        "--access", type=Path, default=ROOT / "public/atlas/home-access.json"
    )
    parser.add_argument(
        "--out", type=Path, default=ROOT / "public/atlas/city-homes.bin.gz"
    )
    opts = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        part = Path(directory) / "origins.json"
        part.write_text(
            json.dumps(read_homes(opts.gml), separators=(",", ":"), allow_nan=False)
        )
        subprocess.run(
            [
                "node",
                str(ROOT / "scripts/prepare-city-homes.mjs"),
                str(part),
                str(opts.graph),
                str(opts.services),
                str(opts.out),
                str(opts.access),
            ],
            check=True,
        )
