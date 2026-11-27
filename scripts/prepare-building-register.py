#!/usr/bin/env python3
"""Build the browser's all-building inspector from an archived municipal WFS GML2 response.

    python scripts/prepare-building-register.py /path/to/Espoo-GIS-Rakennukset.gml /path/to/Espoo-GIS-Osoitteet.gml

Use Python 3.12 and Shapely 2.1.2, as for prepare-city-homes.py. The GML for
the checked-in edition has SHA-256
0c71d2954a0b3a4a77dc67e65c6ec603c372072906e4cd03b6a0d026d7ec4dfb.
The companion municipal address extract used for bilingual street names has SHA-256
f14e0d68852126e71e7f76f1e54dc75b2f8c102544da9b35994a2a2e9359b52c.
"""

import argparse
import gzip
import hashlib
import json
import math
import xml.etree.ElementTree as ET
from collections import defaultdict
from importlib import import_module
from pathlib import Path

# Share the housing archive's exact polygon/point origin and published WFS URL.
housing = import_module("prepare-city-homes")
ROOT = Path(__file__).resolve().parents[1]
ORIGIN = (25_000_000, 6_000_000)
FIELDS = {
    "units": "HUONEISTOT",
    "useCode": "KAYTTOTARKOITUS_KOODI",
    "useLabel": "KAYTTOTARKOITUS",
    "floors": "KERROSLUKU",
    "floorArea": "KERROSALA",
    "permanentId": "PYSYVARAKENNUSTUNNUS",
    "street": "OSOITE",
    "number": "OSOITENUMERO2",
    "baseNumber": "OSOITENUMERO",
    "postalCode": "POSTINUMERO",
}


def field(feature, name):
    raw = feature.findtext("{*}" + FIELDS[name])
    return raw.strip() or None if raw is not None else None


def quantity(feature, name):
    raw = field(feature, name)
    if raw is None:
        return None
    number = float(raw)
    if (
        not math.isfinite(number)
        or number < 0
        or (name != "floorArea" and not number.is_integer())
    ):
        raise ValueError(f"Invalid {FIELDS[name]} value: {raw!r}")
    return int(number) if number.is_integer() else number


def geometry_id(geometry, kind):
    # Match tileBuildingId() and the whole-metre rounding in prepare-city-basemap.py.
    # An exact match with display tiles lets the inspector locate ID-less outlines.
    # Point-only features use original millimetres because no tile polygon exists.
    digest = 0xCBF29CE484222325
    scale = 1000 if kind == "point" else 1
    for ring in geometry.findall(".//{*}coordinates"):
        coords = [
            round(float(a) * scale)
            for pair in ring.text.split()
            for a in pair.split(",")[:2]
        ]
        for value in (len(coords), *coords):
            digest = ((digest ^ value) * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return f"{'point' if kind == 'point' else 'footprint'}-{digest:016x}"


def read_streets(address_source):
    aliases = defaultdict(set)
    count = 0
    timestamp = None
    expected = None
    for _, item in ET.iterparse(address_source, events=["end"]):
        if item.tag.endswith("}FeatureCollection"):
            timestamp = item.get("timeStamp")
            expected = int(item.get("numberOfFeatures", "-1"))
        if not item.tag.endswith("}featureMember"):
            continue
        count += 1
        fi = item[0].findtext("{*}Osoite_suomeksi")
        sv = item[0].findtext("{*}Osoite_ruotsiksi")
        if fi and sv:
            for name in (fi, sv):
                aliases[name.strip().casefold()].add((fi.strip(), sv.strip()))
        item.clear()
    if not timestamp or expected != count or not aliases:
        raise ValueError("Expected the full, dated municipal address register.")
    with address_source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    # Some future street names may collide. Only reuse unambiguous official pairs.
    return {key: next(iter(v)) for key, v in aliases.items() if len(v) == 1}, {
        "source": "City of Espoo, GIS:Osoitteet",
        "sourceUrl": housing.SOURCE.replace("Rakennukset", "Osoitteet"),
        "sourceTimestamp": timestamp,
        "sourceSha256": digest,
        "sourceFeatures": count,
        "fields": ["Osoite_suomeksi", "Osoite_ruotsiksi"],
    }


def build(source, address_source, output):
    aliases, address_metadata = read_streets(address_source)
    rows, uses, street_names = {}, {}, {}
    timestamp = None
    expected = None
    missing_ids = 0
    for _, item in ET.iterparse(source, events=["end"]):
        if item.tag.endswith("}FeatureCollection"):
            timestamp = item.get("timeStamp")
            expected = int(item.get("numberOfFeatures", "-1"))
        if not item.tag.endswith("}featureMember"):
            continue
        feature = item[0]
        geometry = feature.find("{*}Geometry")[0]
        point, kind = housing.coordinate_parts(geometry)
        x, y = [
            round((round(v, 3) - origin) * 1000) for v, origin in zip(point, ORIGIN)
        ]
        id_ = field(feature, "permanentId")
        if not id_:
            id_ = geometry_id(geometry, kind)
            missing_ids += 1
        if id_ in rows:
            raise ValueError(f"Building ID or rendered geometry collision: {id_}")
        use = (field(feature, "useCode"), field(feature, "useLabel"))
        use_index = uses.setdefault(use, len(uses))
        street = field(feature, "street")
        fi, sv = aliases.get(street.casefold() if street else None, (street, None))
        street_index = street_names.setdefault((street, fi, sv), len(street_names))
        number = field(feature, "number") or field(feature, "baseNumber")
        rows[id_] = (
            x,
            y,
            int(kind == "point"),
            quantity(feature, "units"),
            use_index,
            quantity(feature, "floors"),
            quantity(feature, "floorArea"),
            street_index,
            number if street and number != "0" else None,
            field(feature, "postalCode"),
        )
        item.clear()
    if not timestamp or not rows or expected != len(rows):
        raise ValueError("Expected the full, dated municipal register.")
    ids = sorted(rows)
    x, y, points, units, use, floors, area, street, number, postcodes = zip(
        *(rows[i] for i in ids)
    )
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    metadata = {
        "format": 1,
        "source": "City of Espoo, GIS:Rakennukset",
        "sourceUrl": housing.SOURCE,
        "sourceTimestamp": timestamp,
        "sourceSha256": digest,
        "licence": "CC BY 4.0",
        "licenceUrl": "https://creativecommons.org/licenses/by/4.0/",
        "attributionUrl": "https://www.espoo.fi/fi/paikkatiedon-avoin-data",
        "crs": "EPSG:3879",
        "coordOrigin": ORIGIN,
        "count": len(rows),
        "pointCount": sum(points),
        "missingPermanentIds": missing_ids,
        "missingUnitCounts": units.count(None),
        "zeroUnitCounts": units.count(0),
        "fields": FIELDS,
        "streetSource": address_metadata,
        "addressMethod": "Use the register's specific house number (OSOITENUMERO2), falling back to OSOITENUMERO. A lone zero supplies no house number. Street translations come from unambiguous municipal address-register pairs.",
        "pointMethod": "Registered point or GEOS interior point of the footprint, to the nearest millimetre.",
        "idMethod": "Missing municipal identifiers use a geometry digest. A revised footprint can change this fallback identifier.",
    }
    archive = {
        "metadata": metadata,
        "uses": list(uses),
        "ids": ids,
        "eastMm": x,
        "northMm": y,
        "isPoint": points,
        "units": units,
        "useIndex": use,
        "floors": floors,
        "floorArea": area,
        "streets": list(street_names),
        "streetIndex": street,
        "houseNumber": number,
        "postalCode": postcodes,
    }
    encoded = json.dumps(
        archive, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode("utf-8")
    packed = gzip.compress(encoded, compresslevel=9, mtime=0)
    output.write_bytes(packed)
    print(
        f"{len(rows):,} records, {sum(points)} point features, {missing_ids:,} generated IDs, {len(packed):,} bytes"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gml", type=Path)
    parser.add_argument("addresses_gml", type=Path)
    parser.add_argument(
        "--out", type=Path, default=ROOT / "public/atlas/building-register.json.gz"
    )
    args = parser.parse_args()
    build(args.gml, args.addresses_gml, args.out)
