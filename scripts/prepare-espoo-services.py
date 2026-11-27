#!/usr/bin/env python3
"""Extract Espoo service points from the same regional PBF as the workplace walks.

Use the Python dependencies documented in docs/atlas-workplaces.md. To update both
assets, first rebuild the city graph, then run this script with the same local PBF.
"""

import argparse
import gzip
import hashlib
import json
import struct
from pathlib import Path

import osmium
from public_destinations import HSL_URL, LIBRARY_URL, digest, libraries, transit
from pyproj import Transformer
from reviewed_destinations import reviewed_destinations
from shapely import Polygon, contains_xy, prepare, union_all

ROOT = Path(__file__).resolve().parents[1]
KINDS = {
    "amenity": {"kindergarten": "kindergarten"},
}


def envelope(points):
    coords = list(points)
    if not coords:
        return None
    xs, ys = zip(*coords)
    return min(xs), min(ys), max(xs), max(ys)


def object_bounds(obj):
    if obj.is_node():
        p = obj.location
        return (p.lon, p.lat, p.lon, p.lat) if p.valid() else None
    if obj.is_way() and all(n.location.valid() for n in obj.nodes):
        return envelope((n.lon, n.lat) for n in obj.nodes)
    return None


def main(pbf, graph, output, library_file, hsl_file, library_date, review_dir):
    with gzip.open(graph, "rb") as packed:
        if packed.read(8) != b"EWALK1\0\0":
            raise ValueError("Unexpected workplace graph format")
        header = json.loads(packed.read(struct.unpack("<I", packed.read(4))[0]))
    with pbf.open("rb") as stream:
        source_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    if source_hash != header["sourceSha256"]:
        raise ValueError("Use the same PBF edition as the workplace graph.")
    clip = union_all([Polygon(r[0], r[1:]) for r in header["coveragePolygons"]])
    prepare(clip)
    project = Transformer.from_crs(4326, header["crs"], always_xy=True).transform
    features = []
    missing = []
    types = {"n": "node", "w": "way", "r": "relation"}

    def add(row, bounds):
        if bounds is None:
            missing.append(row["id"])
            return
        w, s, e, n = bounds
        lon, lat = round((w + e) / 2, 7), round((s + n) / 2, 7)
        if contains_xy(clip, *project(lon, lat)):
            features.append(
                dict(
                    row,
                    lon=lon,
                    lat=lat,
                    pointSource="node"
                    if row["id"].startswith("node/")
                    else "bounds-centre",
                )
            )

    # Service nodes and ways resolve on the first pass. Relation bounds also
    # need their untagged members, including nested relations where present.
    filters = [(k, v) for k, items in KINDS.items() for v in items]
    stream = (
        osmium.FileProcessor(str(pbf))
        .with_locations()
        .with_filter(osmium.filter.TagFilter(*filters))
    )
    relation_rows, members = {}, {}
    for obj in stream:
        tags = obj.tags
        if (
            tags.get("access") in ("no", "private")
            or tags.get("disused") == "yes"
            or tags.get("abandoned") == "yes"
        ):
            continue
        category = next(
            (
                values[tags.get(k)]
                for k, values in KINDS.items()
                if tags.get(k) in values
            ),
            None,
        )
        if category is None:
            continue
        row = {
            "id": f"{types[obj.type_str()]}/{obj.id}",
            "category": category,
            "name": tags.get("name:fi") or tags.get("name") or "",
        }
        if obj.is_relation():
            relation_rows[obj.id] = row
            members[obj.id] = [(m.type, m.ref) for m in obj.members]
        else:
            add(row, object_bounds(obj))
    unknown = {
        i for refs in members.values() for t, i in refs if t == "r" and i not in members
    }
    while unknown:
        for rel in osmium.FileProcessor(str(pbf), osmium.osm.RELATION).with_filter(
            osmium.filter.IdFilter(unknown)
        ):
            members[rel.id] = [(m.type, m.ref) for m in rel.members]
        for i in unknown:
            members.setdefault(i, None)
        unknown = {
            i
            for refs in members.values()
            if refs
            for t, i in refs
            if t == "r" and i not in members
        }
    wanted = {(t, i) for refs in members.values() if refs for t, i in refs if t != "r"}
    bounds_by_id = {}
    if wanted:
        ids = {i for _, i in wanted}
        stream = (
            osmium.FileProcessor(str(pbf))
            .with_locations()
            .with_filter(osmium.filter.IdFilter(ids))
        )
        for obj in stream:
            key = obj.type_str(), obj.id
            if key in wanted:
                bounds_by_id[key] = object_bounds(obj)

    def relation_bounds(i, path=()):
        if i in path or not members.get(i):
            return None
        boxes = [
            relation_bounds(j, (*path, i)) if t == "r" else bounds_by_id.get((t, j))
            for t, j in members[i]
        ]
        if any(b is None for b in boxes):
            return None
        return (
            min(b[0] for b in boxes),
            min(b[1] for b in boxes),
            max(b[2] for b in boxes),
            max(b[3] for b in boxes),
        )

    for i, row in relation_rows.items():
        add(row, relation_bounds(i))
    transport, feed_version = transit(hsl_file, pbf)
    reviewed, provenance = reviewed_destinations(
        review_dir, libraries(library_file), transport
    )
    for row in reviewed:
        if not contains_xy(clip, *project(row["lon"], row["lat"])):
            raise ValueError(
                f"Reviewed Espoo destination outside graph coverage: {row['id']}"
            )
        features.append(row)
    features.extend(
        row
        for row in transport
        if row["category"] == "bus"
        and contains_xy(clip, *project(row["lon"], row["lat"]))
    )
    features.sort(key=lambda f: f["id"])
    if not features or len({f["id"] for f in features}) != len(features):
        raise ValueError("Expected distinct mapped features.")
    data = {
        "services": features,
        "version": hashlib.sha256(
            json.dumps(features, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest(),
        "timestamp": header["sourceTimestamp"],
        "url": header["sourceUrl"],
        "source": "Espoo destination review, OpenStreetMap, City of Helsinki Service Map, Apteekki.fi and HSL",
        "publicSources": {
            "destinationReview": provenance,
            "libraries": {
                "name": "City of Helsinki Service Map",
                "url": LIBRARY_URL,
                "attributionUrl": "https://servicemap.hel.fi",
                "licence": "CC BY 4.0",
                "retrieved": library_date,
                "sha256": digest(library_file),
            },
            "transit": {
                "name": "Helsinki Region Transport (HSL)",
                "url": HSL_URL,
                "attributionUrl": "https://www.hsl.fi/en/hsl/open-data",
                "licence": "CC BY 4.0",
                "version": feed_version,
                "sha256": digest(hsl_file),
            },
        },
        "licence": "ODbL 1.0",
        "licenceUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
        "attribution": "© OpenStreetMap contributors, Uusimaa extract via OpenStreetMap France",
        "attributionUrl": "https://www.openstreetmap.org/copyright",
        "sourceSha256": source_hash,
        "graphVersion": header["version"],
        "districtSha256": header["districtSha256"],
        "bufferMetres": header["bufferMetres"],
        "extent": {"crs": header["crs"], "projectedBounds": header["projectedBounds"]},
        "boundaryAttribution": header["boundaryAttribution"],
        "incompleteFeaturesInRegionalExtract": len(missing),
        "scope": "Reviewed destinations are in Espoo. Bus stops and day care also cover the 2 km graph buffer.",
        "pointMethod": "Nodes use their OSM point. Ways and relations use their bounding-box centre as a proxy for the service location. A centre can lie outside the building or away from its entrance. Public library locations use the Service Map main entrance when available, otherwise the directory point. HSL bus, tram and train points are boarding locations. Metro entrances come from OSM stop-area membership where available.",
    }
    output.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    print(
        f"{len(features)} service records · {header['sourceTimestamp']} · {output.stat().st_size} bytes"
    )
    print(f"{len(missing)} incomplete candidate geometries in the Uusimaa extract.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument(
        "--graph", type=Path, default=ROOT / "public/atlas/espoo-walk.bin.gz"
    )
    parser.add_argument(
        "--out", type=Path, default=ROOT / "public/atlas/espoo-services.json"
    )
    parser.add_argument(
        "--libraries",
        type=Path,
        required=True,
        help="Complete Service Map service 813 JSON response",
    )
    parser.add_argument(
        "--library-date",
        required=True,
        help="Retrieval date of the Service Map response",
    )
    parser.add_argument("--hsl", type=Path, required=True, help="HSL GTFS zip")
    parser.add_argument(
        "--review-dir",
        type=Path,
        default=ROOT / "docs",
        help="Directory containing the four completed destination review CSV files",
    )
    args = parser.parse_args()
    main(
        args.pbf,
        args.graph,
        args.out,
        args.libraries,
        args.hsl,
        args.library_date,
        args.review_dir,
    )
