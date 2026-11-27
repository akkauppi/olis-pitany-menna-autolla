#!/usr/bin/env python3
"""Prepare the city walking graph from an OpenStreetMap Uusimaa PBF and the atlas district outlines."""

import argparse
import gzip
import hashlib
import json
import math
import struct
import sys
from array import array
from collections import defaultdict
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Polygon, contains_xy, make_valid, prepare, union_all

ROOT = Path(__file__).resolve().parents[1]
PBF_SHA256 = "f11fba68897cad128759ba2f6fa4748f3e1d5f458fdac6a00a4a4cc1852a3dba"
SOURCE = (
    "https://download.openstreetmap.fr/extracts/europe/finland/uusimaa-latest.osm.pbf"
)
DEFAULTS = {
    "footway",
    "pedestrian",
    "steps",
    "path",
    "living_street",
    "residential",
    "unclassified",
    "service",
    "track",
    "tertiary",
    "tertiary_link",
}
TYPES = DEFAULTS | {
    "cycleway",
    "secondary",
    "secondary_link",
    "primary",
    "primary_link",
    "trunk",
    "trunk_link",
}
PERMITTED = {"yes", "designated", "permissive", "official", "public"}
BARRIERS = {
    "entrance",
    "gate",
    "lift_gate",
    "swing_gate",
    "kissing_gate",
    "bollard",
    "cycle_barrier",
    "stile",
    "turnstile",
    "bus_trap",
    "cattle_grid",
    "sally_port",
    "no",
}
ORIGIN = (25450000, 6640000)
CRS = "EPSG:3879"
BUFFER = 2000


def blocked_node(t):
    foot = t.get("foot")
    permission = foot or t.get("access")
    return (
        t.get("locked") == "yes"
        or t.get("foot:conditional")
        or (not foot and t.get("access:conditional"))
        or (permission and permission not in PERMITTED)
        or (
            t.get("barrier")
            and foot not in PERMITTED
            and t.get("barrier") not in BARRIERS
        )
    )


def direction(t, mode):
    specific = t.get("foot:" + mode)
    foot = specific or t.get("foot")
    permission = foot or t.get("access")
    if (
        t.get("foot:" + mode + ":conditional")
        or (not specific and t.get("foot:conditional"))
        or (not foot and t.get("access:conditional"))
        or (permission and permission not in PERMITTED)
    ):
        return False
    if foot in PERMITTED:
        return True
    if t.get("sidewalk") == "separate" or t.get("sidewalk:both") == "separate":
        return False
    if t.get("highway") == "service" and t.get("service") in (
        "driveway",
        "drive-through",
        "emergency_access",
    ):
        return False
    return t.get("highway") in DEFAULTS or any(
        t.get(k) in ("yes", "both", "left", "right")
        for k in ("sidewalk", "sidewalk:both", "sidewalk:right", "sidewalk:left")
    )


def little_endian(values):
    if sys.byteorder != "little":
        values.byteswap()
    return values.tobytes()


def build(pbf, districts_path, output, accept_new_snapshot, node_ids=None):
    with pbf.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != PBF_SHA256 and not accept_new_snapshot:
        raise ValueError(
            "The PBF differs from the frozen Uusimaa archive. Use --accept-new-snapshot to rebuild from a newer Uusimaa edition."
        )
    source_time = (
        osmium.io.Reader(str(pbf)).header().get("osmosis_replication_timestamp")
    )
    if not source_time:
        raise ValueError("A dated regional extract is required.")
    district_bytes = districts_path.read_bytes()
    districts = json.loads(district_bytes)
    # The municipal envelope includes adjacent through-routes and the coastal islands.
    district_polygons = [
        make_valid(Polygon(d["rings"][0], d["rings"][1:]))
        for d in districts["districts"]
    ]
    clip = union_all(district_polygons).buffer(BUFFER)
    prepare(clip)
    to_wgs = Transformer.from_crs(CRS, 4326, always_xy=True)
    to_grid = Transformer.from_crs(4326, CRS, always_xy=True)
    west, south, east, north = to_wgs.transform_bounds(*clip.bounds, densify_pts=100)
    pbf_name = str(pbf)
    blocked = set()
    node_stream = osmium.FileProcessor(pbf_name, osmium.osm.NODE).with_filter(
        osmium.filter.KeyFilter(
            "barrier",
            "locked",
            "foot",
            "foot:conditional",
            "access",
            "access:conditional",
        )
    )
    for obj in node_stream:
        if (
            west <= obj.location.lon <= east
            and south <= obj.location.lat <= north
            and blocked_node(obj.tags)
        ):
            blocked.add(obj.id)
    print(
        f"{len(blocked):,} restricted vertices inside the regional envelope", flush=True
    )

    points, outside, connections, plaza_edges = {}, set(), set(), set()

    def grid_point(ref):
        node = ref.ref
        if node in blocked or node in outside or not ref.location.valid():
            return None
        if node in points:
            return node
        lon, lat = ref.location.lon, ref.location.lat
        if not (west <= lon <= east and south <= lat <= north):
            return None
        x, y = to_grid.transform(lon, lat)
        if not contains_xy(clip, x, y):
            outside.add(node)
            return None
        points[node] = (round((x - ORIGIN[0]) * 1000), round((y - ORIGIN[1]) * 1000))
        return node

    way_stream = (
        osmium.FileProcessor(pbf_name)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        .with_filter(osmium.filter.KeyFilter("highway"))
    )
    for way in way_stream:
        t = dict(way.tags)
        # A mapped outdoor pedestrian plaza joins the ways that share its rim.
        # Iterate its mapped consecutive node pairs just like a linear way.
        # Chords through a square could cross unmapped obstacles or inner rings.
        if t.get("area") == "yes" and not (
            t.get("highway") in {"pedestrian", "footway"}
            and t.get("indoor", "no") == "no"
            and t.get("location") != "indoor"
            and len(way.nodes) >= 4
            and way.is_closed()
        ):
            continue
        if (
            t.get("highway") not in TYPES
            or t.get("indoor") == "yes"
            or t.get("motorroad") == "yes"
            or t.get("construction")
            or t.get("oneway:foot:conditional")
        ):
            continue
        oneway = t.get("oneway:foot")
        forward = oneway not in ("-1", "reverse") and direction(t, "forward")
        backward = oneway not in ("yes", "1", "true") and direction(t, "backward")
        if not forward and not backward:
            continue
        links = plaza_edges if t.get("area") == "yes" else connections
        last = None
        for ref in way.nodes:
            node = grid_point(ref)
            if (
                last is not None
                and node is not None
                and node != last
                and points[last] != points[node]
            ):
                if forward:
                    links.add((node, last))
                if backward:
                    links.add((last, node))
            last = node
    # An outline with no shared node on a mapped approach isn't an access point.
    # Follow shared plaza rims as well, retaining the permitted edge directions.
    neighbours = defaultdict(set)
    for a, b in plaza_edges:
        neighbours[a].add(b)
        neighbours[b].add(a)
    joined = {n for edge in connections for n in edge if n in neighbours}
    queue = list(joined)
    for a in queue:
        for b in neighbours[a] - joined:
            joined.add(b)
            queue.append(b)
    connections.update((a, b) for a, b in plaza_edges if a in joined)
    # Store incoming adjacency, ordered by original OSM node ID in each row.
    used = sorted({n for edge in connections for n in edge})
    index = {node: i for i, node in enumerate(used)}
    coords = array("i", (v for node in used for v in points[node]))
    offsets = array("I", [0]) * (len(used) + 1)
    upstream, lengths = array("I"), array("I")
    for end, start in sorted(connections):
        a, b = points[end], points[start]
        offsets[index[end] + 1] += 1
        upstream.append(index[start])
        lengths.append(max(1, round(math.hypot(a[0] - b[0], a[1] - b[1]))))
    for i in range(len(used)):
        offsets[i + 1] += offsets[i]
    body = b"".join(little_endian(a) for a in [coords, offsets, upstream, lengths])
    body_hash = hashlib.sha256(body).hexdigest()
    if node_ids is not None:
        # Build-time join key for access overlays. OSM IDs are in exactly the same order as graph nodes.
        node_ids.write_bytes(bytes.fromhex(body_hash) + little_endian(array("Q", used)))
    boundary = [clip] if clip.geom_type == "Polygon" else list(clip.geoms)
    coverage = [
        [
            [[round(x, 3), round(y, 3)] for x, y in ring.coords]
            for ring in [poly.exterior, *poly.interiors]
        ]
        for poly in boundary
    ]
    metadata = {
        "version": "espoo-walk-" + body_hash[:16],
        "sourceTimestamp": source_time,
        "sourceUrl": SOURCE,
        "sourceSha256": digest,
        "districtSha256": hashlib.sha256(district_bytes).hexdigest(),
        "graphSha256": body_hash,
        "attribution": "© OpenStreetMap contributors, Uusimaa extract via OpenStreetMap France",
        "license": "ODbL 1.0",
        "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
        "boundaryAttribution": "City of Espoo district outlines, CC BY 4.0",
        "crs": CRS,
        "origin": ORIGIN,
        "bufferMetres": BUFFER,
        "nodes": len(used),
        "edges": len(connections),
        "projectedBounds": list(clip.bounds),
        "coveragePolygons": coverage,
    }
    header = json.dumps(metadata, ensure_ascii=False, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    with (
        output.open("wb") as raw,
        gzip.GzipFile(
            filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6
        ) as gz,
    ):
        gz.write(b"EWALK1\0\0" + struct.pack("<I", len(header)) + header + body)
    print(
        json.dumps(
            {k: v for k, v in metadata.items() if k != "coveragePolygons"},
            indent=2,
            ensure_ascii=False,
        )
    )
    print(f"{output.stat().st_size:,} compressed bytes", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument(
        "--districts", type=Path, default=ROOT / "public/atlas/districts.json"
    )
    parser.add_argument(
        "--out", type=Path, default=ROOT / "public/atlas/espoo-walk.bin.gz"
    )
    parser.add_argument(
        "--accept-new-snapshot",
        action="store_true",
        help="Use a newer Uusimaa PBF, embedding its date and hash.",
    )
    parser.add_argument("--node-ids", type=Path, help="Write graph SHA-256 then ordered little-endian uint64 OSM node IDs for topological joins.")
    opts = parser.parse_args()
    build(opts.pbf, opts.districts, opts.out, opts.accept_new_snapshot, opts.node_ids)
