#!/usr/bin/env python3
"""Independent forward-search audit of two citywide workplace queries. Requires pyproj."""

import gzip
import json
import math
import struct
from hashlib import sha256
from heapq import heappop, heappush
from pathlib import Path

from pyproj import Transformer

BASE = Path(__file__).resolve().parents[1] / "public/atlas"
blob = gzip.decompress((BASE / "espoo-walk.bin.gz").read_bytes())
assert blob[:8] == b"EWALK1\0\0"
(header_len,) = struct.unpack_from("<I", blob, 8)
metadata = json.loads(blob[12 : 12 + header_len])
body = memoryview(blob)[12 + header_len :]
assert sha256(body).hexdigest() == metadata["graphSha256"]
n, m = metadata["nodes"], metadata["edges"]
xy = struct.unpack_from("<" + "i" * (2 * n), body)
offset = struct.unpack_from("<" + "I" * (n + 1), body, 8 * n)
upstream = struct.unpack_from("<" + "I" * m, body, 8 * n + 4 * (n + 1))
lengths = struct.unpack_from("<" + "I" * m, body, 8 * n + 4 * (n + 1) + 4 * m)
assert offset[-1] == m
# Transpose the stored incoming graph. Solve independently from each walking origin.
out = [[] for _ in range(n)]
for v in range(n):
    for idx in range(offset[v], offset[v + 1]):
        u, mm = upstream[idx], lengths[idx]
        assert mm == max(
            1, round(math.hypot(xy[2 * u] - xy[2 * v], xy[2 * u + 1] - xy[2 * v + 1]))
        )
        out[u].append((v, mm))


def snapped(x, y):
    x = (x - metadata["origin"][0]) * 1000
    y = (y - metadata["origin"][1]) * 1000
    node = min(range(n), key=lambda i: (xy[i * 2] - x) ** 2 + (xy[i * 2 + 1] - y) ** 2)
    return node, round(math.hypot(xy[node * 2] - x, xy[node * 2 + 1] - y))


def forward(origin, goals):
    found, best, queue = {}, {origin: 0}, [(0, origin)]
    while queue and len(found) < len(goals):
        dist, node = heappop(queue)
        if best[node] != dist:
            continue
        if node in goals:
            found[node] = dist
        for v, mm in out[node]:
            new = dist + mm
            if new < best.get(v, math.inf):
                best[v] = new
                heappush(queue, (new, v))
    return found


geo = json.loads((BASE / "geography.json").read_bytes())
home = next(b for b in geo["buildings"] if b["id"] == "B-009b4fe43e50")
hxy = [origin + val for origin, val in zip(geo["origin"], home["point"])]
home_node, home_mm = snapped(
    *Transformer.from_crs(3067, 3879, always_xy=True).transform(*hxy)
)
to_grid = Transformer.from_crs(4326, 3879, always_xy=True).transform
# Helsinki Metropolitan Area Service Map unit points, verified 2026-11-27.
fixtures = [
    ("Entresse Library", 24.657864, 60.203636, 9863079),
    ("Kalajärvi Library", 24.739182, 60.306084, 17021569),
]
jobs = [snapped(*to_grid(lon, lat)) for _, lon, lat, _ in fixtures]
answer = forward(home_node, {node for node, _ in jobs})
for (name, lon, lat, expected), (node, connector) in zip(fixtures, jobs):
    there = home_mm + answer[node] + connector
    back = connector + forward(node, {home_node})[home_node] + home_mm
    assert there == expected, (name, there, expected)
    print(
        f"{name}: {there:,} mm home → work, {back:,} mm work → home, endpoint connectors {home_mm:,} + {connector:,} mm"
    )
print(f"{m:,} edge lengths verified · {metadata['version']}")
