#!/usr/bin/env python3
"""Build the Atlas geography from pinned Zroad Git objects, entirely offline."""
import argparse
from decimal import Decimal
import gzip
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET

from pyproj import Transformer
from shapely import Point, Polygon, STRtree, box, make_valid
from shapely.ops import transform

ARCHIVE = "7f2bdaff04bb20c43c2a44290773e91a49afe4c2"
SCENE_REVISION = "63c4de71f9c584dcfb29bce90626eaa7a3aa2d29"
SCENE_HASH = "17924f19940b07e9e3407cc89be278c3c49a34c9990ceafc5a2061134f27996b"
WFS_DIR = "data/source/scenario-builder/espoo-otaniemi-coastal-v1/espoo_wfs/"
WFS_LAYERS = {
    "buildings": ("espoo-buildings.4bc90a2d5b2ff196", "4bc90a2d5b2ff196b87f23f4c0caec237e8d7be187da8c3dc858c265d34324b4"),
    "water": ("espoo-water-areas.ea40df8425d8549b", "ea40df8425d8549b23adf54d6f629e16838b5ff36a7c5a0549705e7447dbaa9a"),
}
ORIGIN = [378000, 6673000]
RESIDENTIAL_CODES = ["0110", "0111", "0112", "0120", "0121", "0130", "0140"]
TO_TM35 = Transformer.from_crs(3879, 3067, always_xy=True).transform
GEO_TO_TM35 = Transformer.from_crs(4326, 3067, always_xy=True).transform


def read_object(repo, revision, path):
    git = ["git", f"--git-dir={repo / '.git-local'}"] if (repo / ".git-local").is_dir() else ["git", "-C", str(repo)]
    return subprocess.check_output([*git, "show", f"{revision}:{path}"])


def check_hash(content, expected, label):
    if sha256(content).hexdigest() != expected:
        raise ValueError(f"Source hash mismatch for {label}")


def local(x, y):
    return [round(x - ORIGIN[0], 3), round(y - ORIGIN[1], 3)]


def rings(poly):
    return [[local(x, y) for x, y in ring.coords] for ring in [poly.exterior, *poly.interiors]]


def wfs_records(repo, key):
    suffix, expected = WFS_LAYERS[key]
    path = WFS_DIR + f"espoo-otaniemi-coastal-v1.{suffix}.gml.gz"
    raw = gzip.decompress(read_object(repo, ARCHIVE, path))
    check_hash(raw, expected, key)
    for member in ET.fromstring(raw).findall("{*}featureMember"):
        feature = member[0]
        gml = feature.find(".//{*}Polygon")
        if not gml.get("srsName", "").endswith("#3879"):
            raise ValueError(f"Unexpected GML CRS for {key}")
        boundaries = [[tuple(map(float, pair.split(",")[:2])) for pair in ring.text.split()]
                      for ring in gml.findall(".//{*}coordinates")]
        yield feature, transform(TO_TM35, Polygon(boundaries[0], boundaries[1:]))


def polygon_parts(geom):
    if geom.is_empty:
        return
    if geom.geom_type == "Polygon":
        yield geom
    elif hasattr(geom, "geoms"):
        for member in geom.geoms:
            yield from polygon_parts(member)


def build(repo):
    raw_scene = read_object(repo, SCENE_REVISION, "public/data/scenario.json")
    check_hash(raw_scene, SCENE_HASH, "walking scenario")
    scene = json.loads(raw_scene)
    node_index = {node["id"]: i for i, node in enumerate(scene["network"]["nodes"])}
    points = [Point(x / 1000, y / 1000) for x, y in (n["xyMm"] for n in scene["network"]["nodes"])]
    node_tree = STRtree(points)
    def snap(point):
        index = min(map(int, node_tree.query_nearest(point)))
        return {"node": index, "connectorMm": round(1000 * point.distance(points[index]))}

    nodes = [local(p.x, p.y) for p in points]
    edges = [[node_index[e["from"]], node_index[e["to"]], e["lengthMm"]] for e in scene["network"]["edges"]]
    sites = [{"id": s["id"], "node": node_index[s["nodeId"]]} for s in scene["lockers"]]

    cells, polygons = [], []
    for c in scene["cells"]:
        boundaries = [[GEO_TO_TM35(x, y) for x, y in ring] for ring in c["polygon"]]
        poly = Polygon(boundaries[0], boundaries[1:])
        polygons.append(poly)
        point = Point(*(v / 1000 for v in c["xyMm"]))
        cells.append({"id": c["id"], "population": c["population"],
                      "point": local(point.x, point.y), **snap(point), "sourceNode": node_index[c["nodeId"]],
                      "sourceConnectorMm": c["connectorMm"], "rings": rings(poly)})
    cell_tree = STRtree(polygons)

    buildings = []
    for record, footprint in wfs_records(repo, "buildings"):
        if not footprint.is_valid or footprint.is_empty:
            raise ValueError("Unexpected invalid building footprint")
        count = Decimal(record.findtext("{*}HUONEISTOT"))
        if count != int(count) or count < 0:
            raise ValueError("Unexpected dwelling count")
        point = footprint.representative_point()
        candidates = cell_tree.query(point, predicate="covered_by")
        cell = min(map(int, candidates), default=-1)
        source_id = record.findtext("{*}PYSYVARAKENNUSTUNNUS")
        if not source_id:
            source_id = record.findtext(".//{*}coordinates")
        feature_id = "B-" + sha256(source_id.encode()).hexdigest()[:12]
        use_code = record.findtext("{*}KAYTTOTARKOITUS_KOODI")
        buildings.append({"id": feature_id, "cell": cell, "units": int(count), "useCode": use_code,
                          "residentialUse": use_code in RESIDENTIAL_CODES, "point": local(point.x, point.y),
                          **snap(point), "rings": rings(footprint)})
    buildings.sort(key=lambda b: b["id"])
    if len({b["id"] for b in buildings}) != len(buildings):
        raise ValueError("Duplicate building ID")

    bounds = node_tree.geometries
    extent = box(min(p.x for p in bounds) - 150, min(p.y for p in bounds) - 150,
                 max(p.x for p in bounds) + 150, max(p.y for p in bounds) + 150)
    water = []
    for _, polygon in wfs_records(repo, "water"):
        valid = polygon if polygon.is_valid else make_valid(polygon)
        for part in polygon_parts(valid.intersection(extent)):
            water.append(rings(part.simplify(0.5, preserve_topology=True)))

    study_buildings = [b for b in buildings if b["cell"] >= 0 and b["units"] > 0]
    residential_buildings = [b for b in study_buildings if b["residentialUse"]]
    provenance = {
        "study": "Tapiola–Otaniemi, Espoo, Finland",
        "crs": "EPSG:3067",
        "sourceSnapshot": scene["snapshotId"],
        "archiveRevision": ARCHIVE,
        "scenarioRevision": SCENE_REVISION,
        "scenarioSha256": SCENE_HASH,
        "inputSha256": {name: data[1] for name, data in WFS_LAYERS.items()},
        "unitField": "HUONEISTOT",
        "principalUse": {"field": "KAYTTOTARKOITUS_KOODI", "residentialCodes": RESIDENTIAL_CODES,
                         "source": "https://stat.fi/fi/luokitukset/rakennus/rakennus_1_20180712/code/01",
                         "missingCodeFootprints": sum(b["useCode"] is None for b in buildings),
                         "studyUnitsMissingCode": sum(b["units"] for b in study_buildings if b["useCode"] is None),
                         "studyResidentialFootprints": len(residential_buildings),
                         "studyResidentialUnits": sum(b["units"] for b in residential_buildings)},
        "sources": [
            {"name": "City of Espoo, GIS:Rakennukset and GIS:Vesialueet", "date": "2026-08-30",
             "url": "https://www.espoo.fi/fi/paikkatiedon-avoin-data", "license": "CC BY 4.0",
             "licenseUrl": "https://creativecommons.org/licenses/by/4.0/"},
            {"name": "© OpenStreetMap contributors, normalized walking graph and derived routes",
             "date": "2026-08-30", "url": "https://www.openstreetmap.org/copyright", "license": "ODbL 1.0",
             "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/"},
            {"name": "Helsinki Region Environmental Services HSY, Population grid 2025",
             "date": "2025", "url": "https://hri.fi/data/en/dataset/vaestotietoruudukko", "license": "CC BY 4.0",
             "licenseUrl": "https://creativecommons.org/licenses/by/4.0/"},
        ],
        "changes": "Selected HSY grid cells and hypothetical candidate nodes from Zroad. Reprojected Espoo footprints joined by interior point. Every grid and building point snapped by shortest projected Euclidean distance to a graph node, with lowest-index tie break. Original Zroad grid snaps retained in sourceNode and sourceConnectorMm. Node indices compacted and coordinates translated. Water clipped and simplified for display.",
    }
    geography = {"version": 1, "origin": ORIGIN, "nodes": nodes, "edges": edges, "sites": sites,
                 "cells": cells, "buildings": buildings, "water": water}
    fingerprint = sha256(json.dumps(geography, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
    provenance["snapshot"] = "atlas-" + fingerprint[:24]
    return {**geography, "provenance": provenance}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="Zroad checkout containing the pinned Git objects")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "public/atlas/geography.json")
    args = parser.parse_args()
    data = build(args.repo)
    content = (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(content)
    selected = [b for b in data["buildings"] if b["cell"] >= 0 and b["units"] > 0]
    print(f"{len(selected)} positive-weight footprints in {len(data['cells'])} cells, "
          f"{sum(b['units'] for b in selected)} recorded units")
    print(f"{len(content):,} bytes · SHA-256 {sha256(content).hexdigest()}")
