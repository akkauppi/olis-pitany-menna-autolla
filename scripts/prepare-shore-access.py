"""Derive shore arrivals from the same OSM edition and vertices as the Espoo foot graph."""
import argparse
import gzip
import hashlib
import json
import math
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
import osmium
from pyproj import Transformer
from shapely import LineString, Point, Polygon, STRtree, make_valid, shortest_line

ROOT = Path(__file__).resolve().parents[1]
ATLAS = ROOT / "public/atlas"
# Matched municipal lake identities in the pinned extract. Several unrelated lakes
# elsewhere in Uusimaa are also called Pitkäjärvi.
LAKE_WAYS = {4912954: "Nuuksion Pitkäjärvi", 8084999: "Hannusjärvi", 171940210: "Lippajärvi"}
LAKE_RELATIONS = {298743: "Bodominjärvi", 1223834: "Nupurinjärvi", 16767581: "Pitkäjärvi"}
PUBLIC = {"yes", "designated", "permissive", "official", "public"}
PATHS = {"footway", "pedestrian", "cycleway", "steps", "path"}
SHORE_BAND = 35
MIN_RUN = 30
MAX_SAMPLE_STEP = 8
CLOSE_ARRIVAL = 10


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def graph_inputs(pbf, ids, districts_file):
    graph = gzip.decompress((ATLAS / "espoo-walk.bin.gz").read_bytes())
    start = 12 + struct.unpack_from("<I", graph, 8)[0]
    meta = json.loads(graph[12:start])
    mapping = ids.read_bytes()
    if (digest(pbf) != meta["sourceSha256"] or digest(districts_file) != meta["districtSha256"]
            or mapping[:32].hex() != meta["graphSha256"]
            or hashlib.sha256(graph[start:]).hexdigest() != meta["graphSha256"]):
        raise ValueError("Use the PBF, districts and node-ID sidecar of the bundled graph")
    count = meta["nodes"]
    node_ids = np.frombuffer(mapping, dtype="<u8", offset=32)
    if len(node_ids) != count:
        raise ValueError("Incomplete OSM node-ID sidecar")
    index = {int(n): i for i, n in enumerate(node_ids)}
    xy = np.frombuffer(graph, dtype="<i4", offset=start, count=2 * count).reshape(-1, 2)
    xy = np.array(meta["origin"]) + xy / 1000
    offsets = np.frombuffer(graph, dtype="<u4", offset=start + 8 * count, count=count + 1)
    incoming = np.frombuffer(graph, dtype="<u4", offset=start + 8 * count + offsets.nbytes, count=meta["edges"])

    def linked(a, b):
        return a in incoming[offsets[b]:offsets[b + 1]] or b in incoming[offsets[a]:offsets[a + 1]]

    return meta, index, xy, linked


def candidates(pbf, bbox, index):
    routes, lakes = {}, {}
    for rel in osmium.FileProcessor(str(pbf), osmium.osm.RELATION):
        tags = rel.tags
        name = tags.get("name", "")
        if rel.id == 50985 or tags.get("route") in {"foot", "walking", "hiking"}:
            for member in rel.members:
                if member.type == "w":
                    routes[member.ref] = (rel.id, name)
        if tags.get("natural") == "water" and LAKE_RELATIONS.get(rel.id) == name:
            for member in rel.members:
                if member.type == "w" and member.role == "outer":
                    lakes[member.ref] = name

    paths, shores, obstacles, parks = [], [], [], []
    transform = Transformer.from_crs(4326, 3879, always_xy=True)
    stream = osmium.FileProcessor(str(pbf)).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
    for way in stream:
        t = way.tags
        road = t.get("highway")
        access = t.get("foot") or t.get("access")
        restricted = bool(access and access not in PUBLIC)
        public_park = t.get("leisure") == "park" and not restricted
        obstacle = (restricted or t.get("barrier") in {"fence", "wall", "hedge", "retaining_wall"}
                    or t.get("building") not in {None, "no"} or t.get("leisure") in {"garden", "marina"}
                    or t.get("landuse") in {"military", "allotments"} or t.get("railway") in {"rail", "light_rail"}
                    or road in {"primary", "secondary", "trunk", "motorway", "residential", "service"})
        water = lakes.get(way.id)
        if t.get("natural") == "coastline":
            water = "sea"
        if way.id in LAKE_WAYS and t.get("natural") == "water" and t.get("name") == LAKE_WAYS[way.id]:
            water = t.get("name")
        path = (road in PATHS and not restricted and (road != "cycleway" or access in PUBLIC)
                and not any(t.get(k) not in {None, "no"} for k in
                            ("bridge", "tunnel", "indoor", "area", "construction", "access:conditional", "foot:conditional"))
                and t.get("man_made") != "pier" and t.get("location") not in {"indoor", "underground"})
        if not (obstacle or water or public_park or path) or len(way.nodes) < 2:
            continue
        first = way.nodes[0].location
        if not first.valid() or not (bbox[0] <= first.lon <= bbox[2] and bbox[1] <= first.lat <= bbox[3]):
            continue
        if path:
            nodes = [n.ref for n in way.nodes]
            if any(n in index for n in nodes):
                paths.append((way.id, nodes, routes.get(way.id), access in PUBLIC, t.get("name")))
        if not (obstacle or public_park or water):
            continue
        coords = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
        if len(coords) < 2:
            continue
        grid = list(zip(*transform.transform(*zip(*coords))))
        line = LineString(grid)
        if water:
            shores.append((water, line))
        geometry = make_valid(Polygon(grid)) if way.is_closed() and len(grid) >= 4 else line
        if obstacle:
            obstacles.append(geometry)
        if public_park and way.is_closed():
            parks.append((t.get("name") or "", geometry))
    return paths, shores, obstacles, parks


def connected_sections(sections):
    """A ranking row represents one connected stretch or one shore arrival."""
    by_node = defaultdict(set)
    for i, (_, nodes) in enumerate(sections):
        for n, *_ in nodes:
            by_node[n].add(i)
    remaining = set(range(len(sections)))
    while remaining:
        component = []
        queue = [min(remaining)]
        remaining.remove(queue[0])
        while queue:
            i = queue.pop()
            component.append(i)
            for n, *_ in sections[i][1]:
                neighbours = remaining.intersection(by_node[n])
                queue.extend(sorted(neighbours))
                remaining.difference_update(neighbours)
        yield [sections[i] for i in sorted(component)]


def build(pbf, ids, output, water_file=None):
    district_file = ATLAS / "districts.json"
    meta, index, xy, linked = graph_inputs(pbf, ids, district_file)
    districts = json.loads(district_file.read_text())["districts"]
    polygons = [make_valid(Polygon(d["rings"][0], d["rings"][1:])) for d in districts]
    district_tree = STRtree(polygons)
    # Read surrounding source geometry too, then require each arrival to lie inside Espoo.
    proj = Transformer.from_crs(3879, 4326, always_xy=True)
    west, south, east, north = meta["projectedBounds"]
    bbox = proj.transform_bounds(west-15000, south-15000, east+15000, north+15000)
    paths, shores, obstacles, parks = candidates(pbf, bbox, index)
    if water_file is not None:
        from city_water import reviewed_shores
        shores = reviewed_shores(water_file)
    shore_tree = STRtree([line for _, line in shores])
    obstacle_tree = STRtree(obstacles)
    park_tree = STRtree([area for _, area in parks])
    groups = defaultdict(list)

    def sample(point, route, permitted):
        district_ids = district_tree.query(point, predicate="intersects")
        if not len(district_ids):
            return None
        near = shore_tree.query_nearest(point, max_distance=SHORE_BAND, all_matches=False)
        if not len(near):
            return None
        water, shore = shores[near[0]]
        gap = shortest_line(point, shore)
        if len(obstacle_tree.query(gap if gap.length else point, predicate="intersects")):
            return None
        park_ids = park_tree.query(point, predicate="intersects")
        if not (route or permitted or len(park_ids)):
            return None
        district = districts[min(district_ids)]["name"]
        park = parks[min(park_ids)][0] if len(park_ids) else ""
        return (district, water), Point(gap.coords[-1]), gap.length, park

    for wid, nodes, route, permitted, way_name in paths:
        # Preselect whole ways before the more expensive corridor/obstacle checks.
        known = [index[n] for n in nodes if n in index]
        if len(known) < 2 or not len(shore_tree.query(LineString(xy[known]), predicate="dwithin", distance=SHORE_BAND)):
            continue
        samples = {n: sample(Point(xy[index[n]]), route, permitted) for n in nodes if n in index}
        runs, run = [], []
        for a, b in zip(nodes, nodes[1:]):
            v, w = samples.get(a), samples.get(b)
            good = v and w and v[0] == w[0] and a != b and linked(index[a], index[b])
            if good:
                edge = LineString(xy[[index[a], index[b]]])
                good = not len(obstacle_tree.query(edge, predicate="intersects"))
                steps = math.ceil(edge.length / MAX_SAMPLE_STEP)
                for i in range(1, steps):
                    mid = sample(edge.interpolate(i/steps, normalized=True), route, permitted)
                    if not mid or mid[0] != v[0]:
                        good = False
                        break
            if good:
                if not run:
                    run = [a]
                run.append(b)
            elif run:
                runs.append(run)
                run = []
        if run:
            runs.append(run)
        def record(run, activity):
            district, water = samples[run[0]][0]
            title = (route[1] if route else "") or way_name or samples[run[0]][3] or ""
            vertices = [[n, index[n], *xy[index[n]].tolist()] for n in run]
            groups[(district, water, activity, title)].append([wid, vertices])

        along = set()
        for run in runs:
            length = LineString(xy[[index[n] for n in run]]).length
            progress = sum(samples[a][1].distance(samples[b][1]) for a, b in zip(run, run[1:]))
            if length >= MIN_RUN and progress >= 0.6 * length:
                record(run, "path")
                along.update(run)
        # A short public spur can approach perpendicular to the shore. Its inland
        # neighbour need not be in the shore band. Keep only the actual arrival.
        for tip, previous in ((nodes[0], nodes[1]), (nodes[-1], nodes[-2])):
            v = samples.get(tip)
            if tip in along or not v or v[2] > CLOSE_ARRIVAL or previous not in index:
                continue
            if not linked(index[tip], index[previous]):
                continue
            approach = LineString(xy[[index[tip], index[previous]]])
            if not len(obstacle_tree.query(approach, predicate="intersects")):
                record([tip], "arrival")
                along.add(tip)

    records = [dict(district=d, water=w, activity=a, title=t, sections=part)
               for (d, w, a, t), sections in sorted(groups.items()) for part in connected_sections(sections)]
    payload = {"graph": meta["version"], "places": records}
    if water_file is not None:
        payload["shorelineSha256"] = digest(water_file)
    output.write_text("// Generated by scripts/prepare-shore-access.py from the pinned OSM graph.\nexport default " +
                      json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace('},{"district"', '},\n{"district"') + ";\n")
    print(len(records), "connected places,", sum(map(len, groups.values())), "sections")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument("node_ids", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "public/walks/shore-access-data.js")
    parser.add_argument("--water-file", type=Path, help="Test alternative Ranta10 shoreline geometry with the same eligible lakes and access rules")
    args = parser.parse_args()
    if args.water_file and args.output.resolve() == (ROOT / "public/walks/shore-access-data.js").resolve():
        parser.error("Write the comparison edition to a separate --output for curation before adoption")
    build(args.pbf, args.node_ids, args.output, args.water_file)
