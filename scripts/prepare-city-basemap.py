#!/usr/bin/env python3
"""Build local display tiles from the Espoo building GML and bundled walking graph."""
import argparse
import gzip
import json
import re
import struct
import xml.etree.ElementTree as ET
from collections import defaultdict
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SIDE = 2000


def build(gml, graph, output):
    tiles = defaultdict(lambda: {"buildings": [], "ids": [], "roads": []})

    def pieces(points):
        west, south = map(min, zip(*points))
        east, north = map(max, zip(*points))
        for col in range(west // SIDE, east // SIDE + 1):
            for row in range(south // SIDE, north // SIDE + 1):
                yield col * SIDE, row * SIDE

    def local(points, x, y):
        return [v for e, n in points for v in (e - x, n - y)]

    count = 0
    for _, element in ET.iterparse(gml, events=["end"]):
        if element.tag.endswith("}FeatureCollection"):
            if count != int(element.attrib["numberOfFeatures"]):
                raise ValueError("Incomplete building register")
            date = element.attrib["timeStamp"]
        if not element.tag.endswith("}featureMember"):
            continue
        count += 1
        shape = element[0].find("{*}Geometry")[0]
        if shape.tag.endswith("}Polygon"):
            rings = []
            for coords in shape.findall(".//{*}coordinates"):
                ring = [tuple(round(float(a)) for a in pair.split(",")[:2]) for pair in coords.text.split()]
                rings.append(ring)
            for x, y in pieces(rings[0]):
                tiles[x, y]["buildings"].append([local(ring, x, y) for ring in rings])
                tiles[x, y]["ids"].append(element[0].findtext("{*}PYSYVARAKENNUSTUNNUS") or "")
        element.clear()

    with gzip.open(graph, "rb") as f:
        buf = f.read()
    header_size = struct.unpack_from("<I", buf, 8)[0]
    meta = json.loads(buf[12:12 + header_size])
    nn, ne = meta["nodes"], meta["edges"]
    words = memoryview(buf)[12 + header_size:]
    xy = words[:8 * nn].cast("i")
    offsets = words[8 * nn:12 * nn + 4].cast("I")
    src = words[12 * nn + 4:12 * nn + 4 + 4 * ne].cast("I")
    points = [(round(meta["origin"][0] + xy[2*i]/1000), round(meta["origin"][1] + xy[2*i+1]/1000)) for i in range(nn)]
    seen = set()
    for i in range(nn):
        for e in range(offsets[i], offsets[i+1]):
            j = src[e]
            key = min(i, j)*nn + max(i, j)
            if key in seen:
                continue
            seen.add(key)
            pair = [points[i], points[j]]
            if pair[0] != pair[1]:
                for x, y in pieces(pair):
                    tiles[x, y]["roads"].extend(local(pair, x, y))
    output.mkdir(parents=True, exist_ok=True)
    index = {}
    for (x, y), tile in sorted(tiles.items()):
        raw = json.dumps(tile, separators=(",", ":")).encode()
        packed = gzip.compress(raw, compresslevel=9, mtime=0)
        name = f"{x}-{y}-{sha256(packed).hexdigest()[:10]}.json.gz"
        (output/name).write_bytes(packed)
        index[f"{x},{y}"] = name
    manifest = {
        "side": SIDE, "crs": "EPSG:3879", "buildingTimestamp": date, "graphVersion": meta["version"],
        "sources": {
            "buildings": {"name": "City of Espoo, GIS:Rakennukset", "date": date[:10],
                          "sourceUrl": "https://www.espoo.fi/fi/paikkatiedon-avoin-data",
                          "licence": "CC BY 4.0", "licenceUrl": "https://creativecommons.org/licenses/by/4.0/"},
            "roads": {"name": meta["attribution"], "date": meta["sourceTimestamp"][:10],
                      "sourceUrl": meta["sourceUrl"], "licence": meta["license"], "licenceUrl": meta["licenseUrl"]},
        },
        "changes": "Building coordinates rounded to metres. Mapped walking edges deduplicated for display. Both layers grouped into 2 km tiles.",
        "tiles": index,
    }
    (output/"index.json").write_text(json.dumps(manifest,separators=(",",":"))+"\n")
    active = set(index.values())
    for old in output.glob("*.json.gz"):
        if re.fullmatch(r"\d+-\d+-[a-f0-9]{10}\.json\.gz", old.name) and old.name not in active:
            old.unlink()
    print(f"{count:,} source buildings, {len(tiles)} tiles")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gml",type=Path)
    parser.add_argument("--graph",type=Path,default=ROOT/"public/atlas/espoo-walk.bin.gz")
    parser.add_argument("--out",type=Path,default=ROOT/"public/atlas/city-tiles")
    opts=parser.parse_args()
    build(opts.gml,opts.graph,opts.out)
