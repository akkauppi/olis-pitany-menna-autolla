#!/usr/bin/env python3
"""Regenerate the Espoo district locator asset. Requires Python 3 and Shapely 2."""

import argparse
import json
import xml.etree.ElementTree as ET
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from shapely import make_valid, unary_union
from shapely.geometry import Point, Polygon, shape

CRS = "EPSG:3879"
CITY = "https://kartat.espoo.fi/teklaogcweb/wfs.ashx"
HSY = "https://kartta.hsy.fi/geoserver/wfs"
EXTENT = "25472304,6643100,25496773,6694664,EPSG:3879"


def wfs_url(endpoint, layer, **extra):
    query = {
        "service": "WFS",
        "version": "1.1.0",
        "request": "GetFeature",
        "typeName": layer,
        "outputFormat": "GML2",
    }
    return endpoint + "?" + urlencode(query | extra)


SOURCES = {
    "municipality": wfs_url(
        "https://geo.stat.fi/geoserver/tilastointialueet/wfs",
        "tilastointialueet:kunta1000k_2026",
        version="1.0.0",
        outputFormat="application/json",
        srsName=CRS,
        cql_filter="kunta='049'",
    ),
    "districts": wfs_url(CITY, "GIS:Kaupunginosat"),
    "water": wfs_url(CITY, "GIS:Vesialueet"),
    "population": wfs_url(
        HSY,
        "asuminen_ja_maankaytto:Vaestotietoruudukko_2025",
        version="1.0.0",
        outputFormat="application/json",
        propertyName="geom,asukkaita",
        srsName=CRS,
        bbox=EXTENT,
    ),
}


def polygons(geometry):
    if geometry.is_empty:
        return
    if geometry.geom_type == "Polygon":
        yield geometry
    elif hasattr(geometry, "geoms"):
        for part in geometry.geoms:
            yield from polygons(part)


def features(xml):
    members = [m[0] for m in xml.findall("{*}featureMember")]
    if len(members) != int(xml.attrib["numberOfFeatures"]):
        raise ValueError("Incomplete City WFS response")
    return members


def gml_polygons(node):
    for poly in node.findall(".//{*}Polygon"):
        if not poly.attrib.get("srsName", "").endswith("#3879"):
            raise ValueError("Unexpected municipal coordinate reference system")
        rings = [
            [tuple(map(float, value.split(",")[:2])) for value in ring.text.split()]
            for ring in poly.findall(".//{*}coordinates")
        ]
        yield from polygons(make_valid(Polygon(rings[0], rings[1:])))


def coordinate_rings(poly):
    return [[[round(x), round(y)] for x, y in ring.coords] for ring in [poly.exterior, *poly.interiors]]


def label(name):
    return "-".join(s.capitalize() for s in name.split("-"))


def build(raw):
    districts = ET.fromstring(raw["districts"])
    hydro = ET.fromstring(raw["water"])
    pops = json.loads(raw["population"])
    if len(pops["features"]) != pops["numberMatched"] or not pops["crs"]["properties"]["name"].endswith(
        "::3879"
    ):
        raise ValueError("Incomplete or unexpected HSY response")
    municipal = json.loads(raw["municipality"])
    if len(municipal["features"]) != 1 or municipal["features"][0]["properties"]["kunta"] != "049":
        raise ValueError("Expected the Statistics Finland Espoo municipality")
    land_mask = shape(municipal["features"][0]["geometry"])
    points = [
        (f["properties"]["asukkaita"], shape(f["geometry"]).centroid)
        for f in pops["features"]
        if f["properties"]["asukkaita"] and f["properties"]["asukkaita"] > 0
    ]
    points.sort(key=lambda p: (-p[0], p[1].x, p[1].y))
    water = unary_union([geom.simplify(6) for f in features(hydro) for geom in gml_polygons(f)])
    out, bounds, land_bounds = [], [], []
    for f in features(districts):
        parts = list(gml_polygons(f))
        if len(parts) != 1:
            raise ValueError("Review multipart municipal district geometry")
        poly = parts[0]
        land = poly.intersection(land_mask).difference(water)
        # Retain islands large enough to be legible in the city-wide overview.
        land_parts = sorted((p for p in polygons(land) if p.area >= 25_000), key=lambda p: -p.area)
        if not land_parts:
            raise ValueError("Missing visible district land")
        simple = poly.simplify(12)
        land_parts = [p.simplify(25) for p in land_parts]
        land_rings = []
        for part in land_parts:
            # Ponds under 2.5 ha fall below the display threshold.
            display = Polygon(part.exterior, [r for r in part.interiors if Polygon(r).area >= 25_000])
            land_rings.extend(coordinate_rings(display))
            land_bounds.append(display.bounds)
        centre = next((p for _, p in points if land.covers(p) and simple.covers(p)), None)
        if centre is None:
            centre = max(polygons(land), key=lambda p: p.area).representative_point()
            source = "interior_land_point"
        else:
            source = "populated_cell"
        location = [round(centre.x), round(centre.y)]
        if not land.covers(Point(location)):
            raise ValueError("Rounded centre lies outside district land")
        out.append(
            {
                "id": f.findtext("{*}KAUPUNGINOSANNUMERO"),
                "name": label(f.findtext("{*}KAUPUNGINOSANNIMI_FI")),
                "centre": location,
                "centreSource": source,
                "rings": coordinate_rings(simple),
                "landRings": land_rings,
            }
        )
        bounds.append(poly.bounds)

    def extent(boxes):
        return [
            round(min(b[0] for b in boxes)),
            round(min(b[1] for b in boxes)),
            round(max(b[2] for b in boxes)),
            round(max(b[3] for b in boxes)),
        ]

    return {
        "crs": CRS,
        "bounds": extent(bounds),
        "landBounds": extent(land_bounds),
        "districts": sorted(out, key=lambda d: d["name"].casefold()),
        "provenance": {
            "attribution": "City of Espoo (districts and water), Statistics Finland (2026 generalised coastal outline) and Helsinki Region Environmental Services HSY (2025 population grid), CC BY 4.0.",
            "licence": "https://creativecommons.org/licenses/by/4.0/",
            "municipalSource": "https://www.espoo.fi/fi/paikkatiedon-avoin-data",
            "coastSource": "https://stat.fi/en/services/statistical-data-services/geographic-data/statistical-areas/municipality-based-statistical-units",
            "populationSource": "https://hri.fi/data/en/dataset/vaestotietoruudukko",
            "retrievedAt": districts.get("timeStamp"),
            "queries": SOURCES,
            "sourceSha256": {key: sha256(content).hexdigest() for key, content in raw.items()},
            "method": "District boundaries simplified to 12 m. Land display intersects the Statistics Finland 1:1,000,000 municipal shoreline with districts, removes municipal mapped water, simplifies to 25 m and omits islands and ponds below 2.5 hectares. Coordinates round to metres. Each default centre uses the most populated published 250 m cell centre on district land, or an interior land point where none exists.",
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input-dir",
        type=Path,
        help="Read districts.gml, water.gml, municipality.json and population.json from a directory",
    )
    parser.add_argument(
        "--out", type=Path, default=Path(__file__).resolve().parents[1] / "public/atlas/districts.json"
    )
    args = parser.parse_args()
    raw = {}
    for source, url in SOURCES.items():
        if args.input_dir:
            filename = source + (".json" if source in ("population", "municipality") else ".gml")
            raw[source] = (args.input_dir / filename).read_bytes()
        else:
            with urlopen(url, timeout=90) as response:
                raw[source] = response.read()
    result = build(raw)
    args.out.write_text(json.dumps(result, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"{len(result['districts'])} districts, {args.out.stat().st_size:,} bytes")
