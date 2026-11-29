"""Build the display and shore-measurement polygons from Syke Ranta10. Requires Shapely 2."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from shapely import box, get_parts, make_valid, set_precision, union_all
from shapely.geometry import LineString, Polygon, shape

ROOT = Path(__file__).resolve().parents[1]
EXTENT = (25470000, 6641000, 25499000, 6697000)  # covers the full bundled walking graph
LAYERS = {
    "sea": "Ranta10_Meri",
    "lake": "Ranta10_Jarvi",
    "river": "Ranta10_Aluemainen_joki",
}
WFS = "https://paikkatiedot.ymparisto.fi/geoserver/syke_rantaviiva/ows"
DEFAULT_FILE = ROOT / "public/atlas/city-water.json.gz"


def url(layer):
    return (
        WFS
        + "?"
        + urlencode(
            {
                "service": "WFS",
                "version": "2.0.0",
                "request": "GetFeature",
                "typeNames": "syke_rantaviiva:" + layer,
                "outputFormat": "application/json",
                "srsName": "EPSG:3879",
                "bbox": "357000,6638000,391000,6699000,EPSG:3067",
            }
        )
    )


def polygons(geom):
    if isinstance(geom, Polygon) and not geom.is_empty:
        yield geom
    elif geom.geom_type in ("MultiPolygon", "GeometryCollection"):
        for part in get_parts(geom):
            yield from polygons(part)


# Match the historically reviewed OSM waterbody identities to national lake IDs.
REVIEWED_LAKES = {
    "81.057.1.030": "Nuuksion Pitkäjärvi",
    "81.055.1.002": "Bodominjärvi",
    "81.055.1.010": "Pitkäjärvi",
    "81.057.1.027": "Nupurinjärvi",
    "81.055.1.008": "Lippajärvi",
    "81V054.1.001": "Hannusjärvi",
}


def read_faces(path=DEFAULT_FILE):
    data = json.loads(gzip.decompress(path.read_bytes()))
    if (data["schema"], data["crs"], data["unitsPerMetre"]) != (
        "espoo-water/v1",
        "EPSG:3879",
        10,
    ):
        raise ValueError("Incompatible water geometry")
    ox, oy = data["extent"][:2]
    for f in data["polygons"]:
        rings = [
            [(ox + x / 10, oy + y / 10) for x, y in zip(a[::2], a[1::2])]
            for a in f["rings"]
        ]
        yield f["kind"], f["lakeCode"], Polygon(rings[0], rings[1:])


def reviewed_shores(path=DEFAULT_FILE):
    # Only water bodies already in the eligibility policy can supply candidates.
    frame = box(*EXTENT).boundary
    shores = []
    for kind, code, poly in read_faces(path):
        name = "sea" if kind == "sea" else REVIEWED_LAKES.get(code)
        if not name:
            continue
        for ring in [poly.exterior, *poly.interiors]:
            for line in get_parts(ring.difference(frame)):
                points = list(line.coords)
                for start in range(0, len(points) - 1, 32):
                    shores.append((name, LineString(points[start : start + 33])))
    return shores


def build(inputs):
    clip = box(*EXTENT)
    records = []
    sources = {}
    for kind, layer in LAYERS.items():
        data = json.loads(inputs[kind])
        features = data["features"]
        if (
            data["crs"]["properties"]["name"] != "urn:ogc:def:crs:EPSG::3879"
            or data["numberMatched"] != len(features)
            or not features
        ):
            raise ValueError("Incomplete or incompatible Ranta10 response for " + layer)
        # Hash feature content, excluding the server's per-request response timestamp.
        canonical = sorted(features, key=lambda f: f["id"])
        sources[kind] = {
            "url": url(layer),
            "returned": len(features),
            "featuresSha256": hashlib.sha256(
                json.dumps(canonical, sort_keys=True).encode()
            ).hexdigest(),
        }
        groups = {}
        for f in canonical:
            geom = make_valid(shape(f["geometry"])).intersection(clip)
            if geom.area == 0:
                continue
            # Join administrative sea basins before measuring their physical coast.
            # Individual lake identities remain available for reviewed lake targets.
            key = f["id"] if kind == "lake" else kind
            lake_code = f["properties"].get("jarvitunnus")
            groups.setdefault((key, lake_code), []).extend(polygons(geom))
        for (key, lake_code), parts in groups.items():
            for poly in polygons(set_precision(union_all(parts).simplify(0.5), 0.1)):
                rings = []
                for ring in [poly.exterior, *poly.interiors]:
                    rings.append(
                        [
                            value
                            for x, y in list(ring.coords)[:-1]
                            for value in (
                                round((x - EXTENT[0]) * 10),
                                round((y - EXTENT[1]) * 10),
                            )
                        ]
                    )
                records.append(
                    {"kind": kind, "id": key, "lakeCode": lake_code, "rings": rings}
                )
    return {
        "schema": "espoo-water/v1",
        "crs": "EPSG:3879",
        "extent": EXTENT,
        "unitsPerMetre": 10,
        "reviewedLakes": {name: code for code, name in REVIEWED_LAKES.items()},
        "attribution": "Rantaviiva10-aineisto, Lähde: Syke, MML (CC BY 4.0)",
        "sources": sources,
        "polygons": records,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cache",
        type=Path,
        required=True,
        help="Directory for complete regional WFS responses",
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_FILE)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    inputs = {}
    for kind, layer in LAYERS.items():
        path = args.cache / (layer + ".json")
        if not path.exists():
            with urlopen(url(layer), timeout=120) as response:
                raw = response.read()
            json.loads(raw)["features"]
            path.write_bytes(raw)
        inputs[kind] = path.read_bytes()
    payload = json.dumps(
        build(inputs), separators=(",", ":"), ensure_ascii=False
    ).encode()
    args.output.write_bytes(gzip.compress(payload, mtime=0))
