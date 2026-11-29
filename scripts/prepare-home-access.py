#!/usr/bin/env python3
"""Derive residential endpoint attachments from explicit OSM destination access.

    python scripts/prepare-workplaces.py uusimaa.osm.pbf --node-ids /tmp/node-ids.bin
    python scripts/prepare-home-access.py uusimaa.osm.pbf /tmp/node-ids.bin
    python scripts/prepare-city-homes.py buildings.gml

Prefer the established single-way destination access. An additional bounded
search can follow mapped residential driveways and destination ways through
shared OSM nodes. Both are origin attachments only.
"""

import argparse
import gzip
import hashlib
import heapq
import importlib.util
import json
import math
import struct
import sys
from array import array
from collections import Counter, defaultdict
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Polygon, contains_xy, prepare, union_all

ROOT = Path(__file__).resolve().parents[1]
module = importlib.util.spec_from_file_location(
    "public_walk", Path(__file__).with_name("prepare-workplaces.py")
)
public = importlib.util.module_from_spec(module)
module.loader.exec_module(public)
LIMIT_MM = 250_000
PEDESTRIAN = {"footway", "pedestrian", "steps", "path"}


def read_array(view, code):
    if sys.byteorder == "little":
        return view.cast(code)
    a = array(code)
    a.frombytes(view)
    a.byteswap()
    return a


def read_graph(path, node_ids):
    data = gzip.decompress(path.read_bytes())
    if data[:8] != b"EWALK1\0\0":
        raise ValueError("Unexpected graph format.")
    start = 12 + struct.unpack_from("<I", data, 8)[0]
    meta = json.loads(data[12:start])
    body = memoryview(data)[start:]
    sidecar = node_ids.read_bytes()
    digest = hashlib.sha256(body).digest()
    if sidecar[:32] != digest or digest.hex() != meta["graphSha256"]:
        raise ValueError("OSM vertex IDs must come from this exact graph build.")
    ids = read_array(memoryview(sidecar)[32:], "Q")
    n, edges = meta["nodes"], meta["edges"]
    xy_end, offsets_end = 8 * n, 8 * n + 4 * (n + 1)
    from_end = offsets_end + 4 * edges
    if len(ids) != n or len(body) != from_end + 4 * edges:
        raise ValueError("Incomplete graph or OSM IDs.")
    return (
        meta,
        ids,
        read_array(body[:xy_end], "i"),
        read_array(body[xy_end:offsets_end], "I"),
        read_array(body[offsets_end:from_end], "I"),
        read_array(body[from_end:], "I"),
    )


def components(n, offsets, upstream):
    parent = list(range(n))
    size = [1] * n

    def find(v):
        while v != parent[v]:
            parent[v] = parent[parent[v]]
            v = parent[v]
        return v

    for end in range(n):
        for j in range(offsets[end], offsets[end + 1]):
            a, b = find(end), find(upstream[j])
            if a != b:
                if size[a] < size[b]:
                    a, b = b, a
                parent[b] = a
                size[a] += size[b]
    return [find(v) for v in range(n)]


def endpoint_direction(t, mode):
    """Only explicit destination access, respecting mode overrides and direction."""
    specific = t.get("foot:" + mode) or t.get("foot")
    permission = specific or t.get("access:" + mode) or t.get("access")
    if permission != "destination" or (
        not specific and t.get("highway") not in PEDESTRIAN
    ):
        return False
    if any(
        t.get(k)
        for k in (
            "foot:" + mode + ":conditional",
            "foot:conditional",
            "access:conditional",
            "access:" + mode + ":conditional",
            "oneway:foot:conditional",
        )
    ):
        return False
    if (
        t.get("area") == "yes"
        or t.get("locked") == "yes"
        or t.get("motorroad") == "yes"
        or t.get("construction")
        or t.get("indoor", "no") != "no"
        or t.get("location") == "indoor"
        or t.get("highway") not in public.TYPES
    ):
        return False
    oneway = t.get("oneway:foot", "no")
    return oneway in ("no", "0", "false") or (
        oneway in ("yes", "1", "true")
        if mode == "forward"
        else oneway in ("-1", "reverse")
    )


def candidate_exits(points, components, main):
    """Walk backwards on ONE permitted directed way, stopping at gaps/another component."""
    exit_node, component, length = None, None, 0
    tail = []
    for item in reversed(points):
        if item is None:
            exit_node, component, tail = None, None, []
            continue
        node, xy = item
        if node is not None and components[node] == main:
            exit_node, component, length, tail = node, None, 0, [xy]
        elif exit_node is not None:
            length += max(1, round(math.dist(tail[-1], xy))) if xy != tail[-1] else 0
            if length > LIMIT_MM or (
                node is not None
                and component is not None
                and components[node] != component
            ):
                exit_node, tail = None, []
                continue
            if xy != tail[-1]:
                tail.append(xy)
            if node is not None and length:
                component = components[node]
                yield node, exit_node, length, list(reversed(tail))


def propagate(seeds, offsets, upstream, lengths):
    """One reverse multi-source shortest walk over the original public component to an exit."""
    best, towards, queue = {}, {}, []
    for v, (length, exit_node, way, points) in sorted(seeds.items()):
        best[v] = (length, exit_node, way, v)
        heapq.heappush(queue, (*best[v], v))
    while queue:
        d, exit_node, way, seed, v = heapq.heappop(queue)
        if (d, exit_node, way, seed) != best[v]:
            continue
        for j in range(offsets[v], offsets[v + 1]):
            u, nd = upstream[j], d + lengths[j]
            candidate = (nd, exit_node, way, seed)
            if nd <= LIMIT_MM and (u not in best or candidate < best[u]):
                best[u], towards[u] = candidate, v
                heapq.heappush(queue, (*candidate, u))
    return best, towards


def driveway_direction(tags, direction, *, resident_service_roads=False):
    """Infer resident egress on a mapped outdoor driveway with no contrary access evidence."""
    unclassified_destination = (resident_service_roads and not tags.get("service")
                                and tags.get("access") == "destination")
    if tags.get("highway") != "service" or (tags.get("service") != "driveway" and not unclassified_destination):
        return False
    permission = (
        tags.get("foot:" + direction)
        or tags.get("foot")
        or tags.get("access:" + direction)
        or tags.get("access")
    )
    if permission not in (None, "destination", *public.PERMITTED):
        return False
    if any(
        tags.get(k)
        for k in (
            "access:conditional",
            "access:" + direction + ":conditional",
            "foot:conditional",
            "foot:" + direction + ":conditional",
            "oneway:foot:conditional",
        )
    ):
        return False
    if (
        tags.get("indoor", "no") != "no"
        or tags.get("area") == "yes"
        or tags.get("construction")
        or tags.get("locked") == "yes"
        or tags.get("motorroad") == "yes"
        or tags.get("location", "surface") != "surface"
    ):
        return False
    oneway = tags.get("oneway:foot", "no")
    return oneway in ("no", "0", "false") or oneway in (
        ("yes", "1", "true") if direction == "forward" else ("-1", "reverse")
    )


def inferred_exits(
    incoming, coordinates, groups, main, offsets, upstream, lengths, origin
):
    """Reverse shortest paths to the first public-core vertex, over actual shared OSM node IDs.
    Negative keys are intermediate OSM nodes. Nonnegative keys index the public walking graph.
    Public links on a disconnected component may participate in the first leg.
    """
    costs, towards, queue = {}, {}, []
    for v in incoming:
        if v >= 0 and groups[v] == main:
            costs[v] = (0, v)
            heapq.heappush(queue, (0, v, v))
    while queue:
        cost, exit_node, v = heapq.heappop(queue)
        if costs[v] != (cost, exit_node):
            continue
        edges = incoming.get(v, ())
        if v >= 0 and groups[v] != main:
            edges = list(edges) + [
                (upstream[e], lengths[e], None)
                for e in range(offsets[v], offsets[v + 1])
            ]
        for u, length, way in edges:
            if u >= 0 and groups[u] == main:
                continue
            candidate = (cost + length, exit_node)
            if candidate[0] <= LIMIT_MM and (u not in costs or candidate < costs[u]):
                costs[u] = candidate
                towards[u] = (v, way)
                heapq.heappush(queue, (*candidate, u))
    paths = {}
    for v in sorted(towards):
        if v < 0:
            continue
        length, exit_node = costs[v]
        u, points, ways = v, [], []
        while u != exit_node:
            points.append(coordinates(u))
            u, way = towards[u]
            if way is not None and (not ways or ways[-1] != way):
                ways.append(way)
        points.append(coordinates(exit_node))
        paths[v] = {
            "node": exit_node,
            "lengthMm": length,
            "ways": ways,
            "points": [[origin[0] + x / 1000, origin[1] + y / 1000] for x, y in points],
        }
    return paths


def build(pbf, node_ids, graph_file, output, *, resident_service_roads=False):
    meta, ids, coords, offsets, upstream, lengths = read_graph(graph_file, node_ids)
    with pbf.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != meta["sourceSha256"]:
            raise ValueError(
                "Restricted access must come from the same source PBF as the public graph."
            )
    groups = components(len(ids), offsets, upstream)
    main, main_count = Counter(groups).most_common(1)[0]
    index = {osm_id: i for i, osm_id in enumerate(ids)}
    clip = union_all([Polygon(poly[0], poly[1:]) for poly in meta["coveragePolygons"]])
    prepare(clip)
    proj = Transformer.from_crs(4326, meta["crs"], always_xy=True)
    west, south, east, north = Transformer.from_crs(
        meta["crs"], 4326, always_xy=True
    ).transform_bounds(*clip.bounds, densify_pts=100)
    origin = meta["origin"]
    blocked = set()
    for node in osmium.FileProcessor(str(pbf), osmium.osm.NODE).with_filter(
        osmium.filter.KeyFilter(
            "barrier",
            "locked",
            "foot",
            "foot:conditional",
            "access",
            "access:conditional",
        )
    ):
        if (
            west <= node.location.lon <= east
            and south <= node.location.lat <= north
            and public.blocked_node(node.tags)
        ):
            blocked.add(node.id)

    def point(ref):
        if ref.ref in blocked or not ref.location.valid():
            return None
        i = index.get(ref.ref)
        if i is not None:
            return i, (coords[2 * i], coords[2 * i + 1])
        if not (
            west <= ref.location.lon <= east and south <= ref.location.lat <= north
        ):
            return None
        x, y = proj.transform(ref.location.lon, ref.location.lat)
        if not contains_xy(clip, x, y):
            return None
        return None, (round((x - origin[0]) * 1000), round((y - origin[1]) * 1000))

    ways = (
        osmium.FileProcessor(str(pbf))
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        .with_filter(
            osmium.filter.KeyFilter(
                "access",
                "access:forward",
                "access:backward",
                "foot",
                "foot:forward",
                "foot:backward",
                "service",
            )
        )
    )
    seeds, intermediate = {}, {}
    local_incoming = defaultdict(list)
    for way in ways:
        tags = way.tags
        forward, backward = (
            endpoint_direction(tags, "forward"),
            endpoint_direction(tags, "backward"),
        )
        out = forward or driveway_direction(tags, "forward", resident_service_roads=resident_service_roads)
        back = backward or driveway_direction(tags, "backward", resident_service_roads=resident_service_roads)
        if not (out or back):
            continue
        pts = [point(ref) for ref in way.nodes]
        previous = None
        for ref, item in zip(way.nodes, pts):
            if item is None:
                previous = None
                continue
            vertex, xy = item
            key = vertex if vertex is not None else -ref.ref
            if key < 0:
                intermediate[key] = xy
            if previous:
                u, before = previous
                length = round(math.dist(before, xy))
                if 0 < length <= LIMIT_MM:
                    if out:
                        local_incoming[key].append((u, length, way.id))
                    if back:
                        local_incoming[u].append((key, length, way.id))
            previous = key, xy
        for ordered in ([pts] if forward else []) + (
            [list(reversed(pts))] if backward else []
        ):
            for v, exit_node, length, path in candidate_exits(ordered, groups, main):
                candidate = (length, exit_node, way.id, path)
                if v not in seeds or candidate < seeds[v]:
                    seeds[v] = candidate
    best, towards = propagate(seeds, offsets, upstream, lengths)
    paths = {}
    for v, (length, exit_node, way, seed) in sorted(best.items()):
        u, points = v, []
        while u != seed:
            points.append((coords[2 * u], coords[2 * u + 1]))
            u = towards[u]
        points.extend(seeds[seed][3])
        paths[v] = {
            "node": exit_node,
            "lengthMm": length,
            "points": [[origin[0] + x / 1000, origin[1] + y / 1000] for x, y in points],
            "ways": [way],
        }

    def coordinates(v):
        return (coords[2 * v], coords[2 * v + 1]) if v >= 0 else intermediate[v]

    fallback = inferred_exits(
        local_incoming, coordinates, groups, main, offsets, upstream, lengths, origin
    )
    # A longer inferred path cannot help a home rejected by the total first-leg limit.
    fallback = {
        v: p
        for v, p in fallback.items()
        if v not in paths or p["lengthMm"] < paths[v]["lengthMm"]
    }
    output.write_text(
        json.dumps(
            {
                "graphVersion": meta["version"],
                "graphSha256": meta["graphSha256"],
                "sourceSha256": meta["sourceSha256"],
                "sourceTimestamp": meta["sourceTimestamp"],
                "sourceUrl": meta["sourceUrl"],
                "attribution": meta["attribution"],
                "license": meta["license"],
                "licenseUrl": meta["licenseUrl"],
                "crs": meta["crs"],
                "limitMm": LIMIT_MM,
                "mainComponentNodes": main_count,
                "candidateNodes": len(paths),
                "restrictedWays": len({p["ways"][0] for p in paths.values()}),
                "method": "Shortest directed path on the original isolated public component and one explicitly destination-permitted OSM way to the largest public weak component. Generic access=destination applies only to footway, path, steps or pedestrian; other supported classes require explicit foot access. Shared OSM vertices are required at both ends. The housing archive applies a 250 m total cap including the initial straight connector. This modeled first leg is fixed independently of the final destination.",
                "fallbackMethod": "If ordinary routing and the explicit single-way first leg fail, follow shared OSM vertices on mapped outdoor driveways and destination-access ways to the public core. Respect pedestrian direction, blocked nodes and access restrictions. Resident egress is inferred. Maximum complete first leg 250 m.",
                **({"residentEgressPolicy": "destination_service_road_trial_v1"} if resident_service_roads else {}),
                "paths": paths,
                "fallbackPaths": fallback,
            },
            separators=(",", ":"),
            ensure_ascii=False,
        )
        + "\n"
    )
    print(
        f"{main_count:,} core vertices; {len(seeds):,} attachment sites; {len(paths):,} candidate origin vertices; {output.stat().st_size:,} bytes."
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("pbf", type=Path)
    p.add_argument("node_ids", type=Path)
    p.add_argument(
        "--graph", type=Path, default=ROOT / "public/atlas/espoo-walk.bin.gz"
    )
    p.add_argument("--out", type=Path, default=ROOT / "public/atlas/home-access.json")
    p.add_argument("--resident-service-roads", action="store_true",
                   help="Trial resident egress along mapped unclassified, destination-access service roads.")
    opts = p.parse_args()
    build(opts.pbf, opts.node_ids, opts.graph, opts.out, resident_service_roads=opts.resident_service_roads)
