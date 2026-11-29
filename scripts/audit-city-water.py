"""Compare physical water on the two map editions with identical homes and graph vertices."""

import argparse
import gzip
import hashlib
import json
import struct
from pathlib import Path

import numpy as np
from city_water import DEFAULT_FILE, ROOT, read_faces
from shapely import contains_xy, make_valid, prepare, union_all
from shapely.geometry import Point, Polygon

ATLAS = ROOT / "public/atlas"


def archive(name):
    data = gzip.decompress((ATLAS / name).read_bytes())
    start = 12 + struct.unpack_from("<I", data, 8)[0]
    return json.loads(data[12:start]), data[start:]


def mask(rings):
    result = Polygon()
    for coords in rings:
        result = result.symmetric_difference(make_valid(Polygon(coords)))
    return result


def counts(old, new, selected, units):
    def total(matches):
        return int(units[selected & matches].sum())

    return {
        "population": total(True),
        "oldWater": total(old),
        "newWater": total(new),
        "waterToLand": total(old & ~new),
        "landToWater": total(~old & new),
    }


def mapped_structures(pbf, sidecar, graph, selected):
    import osmium

    with pbf.open("rb") as f:
        assert hashlib.file_digest(f, "sha256").hexdigest() == graph["sourceSha256"]
    ids = sidecar.read_bytes()
    assert ids[:32].hex() == graph["graphSha256"]
    osm_ids = np.frombuffer(ids, dtype="<u8", offset=32)
    assert len(osm_ids) == len(selected)
    wet_ids = set(map(int, osm_ids[selected]))
    tagged = set()
    by_tag = {}
    for way in osmium.FileProcessor(str(pbf), osmium.osm.WAY).with_filter(
        osmium.filter.KeyFilter("bridge", "tunnel", "man_made", "ford")
    ):
        tags = [
            k
            for k in ("bridge", "tunnel", "ford")
            if way.tags.get(k) not in (None, "no")
        ]
        if way.tags.get("man_made") == "pier":
            tags.append("pier")
        if not tags:
            continue
        hits = wet_ids.intersection(n.ref for n in way.nodes)
        for tag in tags:
            by_tag.setdefault(tag, set()).update(hits)
        tagged.update(hits)
    return {
        "verticesOnTaggedWays": len(tagged),
        "byTag": {k: len(v) for k, v in by_tag.items()},
        "withoutTheseTags": len(wet_ids - tagged),
        "osmNodeIdsWithoutTheseTags": sorted(wet_ids - tagged),
        "sourceSha256": graph["sourceSha256"],
    }


def run(pbf=None, sidecar=None):
    districts = json.loads((ATLAS / "districts.json").read_bytes())["districts"]
    areas = {d["name"]: mask(d["rings"]) for d in districts}
    city = union_all(list(areas.values()))
    old_land = union_all([mask(d["landRings"]) for d in districts])
    old_water = city.difference(old_land)
    faces = list(read_faces())
    water = union_all([g for _, _, g in faces])
    for g in [city, old_water, water, *areas.values()]:
        prepare(g)
    h, hb = archive("city-homes.bin.gz")
    n = h["homes"]
    home = np.frombuffer(hb, "<i4", count=3 * n).reshape(3, n)
    xy = home[:2].T / 1000 + h["coordOrigin"]
    g, gb = archive("espoo-walk.bin.gz")
    net = (
        np.frombuffer(gb, "<i4", count=2 * g["nodes"]).reshape(-1, 2) / 1000
        + g["origin"]
    )
    out = {
        "geometrySha256": hashlib.sha256(DEFAULT_FILE.read_bytes()).hexdigest(),
        "housing": h["version"],
        "graph": g["version"],
        "universe": "Points inside Espoo district polygons. Water polygon interiors only.",
    }
    for label, points, units in [
        ("homes", xy, np.ones(n, dtype=int)),
        ("apartments", xy, home[2]),
        ("networkVertices", net, np.ones(len(net), dtype=int)),
    ]:
        x, y = points.T
        inside = contains_xy(city, x, y)
        old = contains_xy(old_water, x, y)
        new = contains_xy(water, x, y)
        out[label] = {"Espoo": counts(old, new, inside, units)}
        for name, boundary in areas.items():
            out[label][name] = counts(old, new, contains_xy(boundary, x, y), units)
        if label == "homes":
            ids = hb[-h["idBytes"] :].decode().splitlines()
            out["homesInsideNewWater"] = [
                {
                    "id": ids[i],
                    "apartments": int(home[2, i]),
                    "point": xy[i].tolist(),
                    "waterKind": next(
                        kind for kind, _, geom in faces if geom.covers(Point(xy[i]))
                    ),
                    "inwardMetres": round(Point(xy[i]).distance(water.boundary), 2),
                }
                for i in np.flatnonzero(inside & new)
            ]
        if label == "networkVertices" and pbf:
            out["structureCheck"] = mapped_structures(pbf, sidecar, g, inside & new)
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--pbf", type=Path)
    parser.add_argument("--node-ids", type=Path)
    args = parser.parse_args()
    if bool(args.pbf) != bool(args.node_ids):
        parser.error(
            "Supply both the graph PBF and node-ID sidecar for the structure check"
        )
    args.output.write_text(
        json.dumps(run(args.pbf, args.node_ids), indent=2, ensure_ascii=False) + "\n"
    )
