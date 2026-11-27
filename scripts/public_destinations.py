"""Public library entrances and transit boarding points for the Espoo study."""

import csv
import hashlib
import io
import json
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

import osmium

LIBRARY_URL = "https://api.hel.fi/servicemap/v2/unit/?service=813&format=json&page_size=250&only=id,name,street_address,location,entrances,municipality"
HSL_URL = "https://infopalvelut.storage.hsldev.com/gtfs/hsl.zip"


def digest(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def libraries(path):
    data = json.loads(Path(path).read_bytes())
    if data["next"] or len(data["results"]) != data["count"] or not data["count"]:
        raise ValueError(
            "Expected the complete public library directory (service 813)."
        )
    for unit in data["results"]:
        location = unit.get("location")
        main = next(
            (
                e["location"]
                for e in unit["entrances"]
                if e["is_main_entrance"] and e["location"]
            ),
            None,
        )
        point = main or location
        if not point or point["type"] != "Point":
            continue
        yield dict(
            id=f"servicemap/{unit['id']}",
            category="library",
            name=unit["name"]["fi"],
            lon=point["coordinates"][0],
            lat=point["coordinates"][1],
            address=(unit.get("street_address") or {}).get("fi"),
            source="servicemap",
            pointSource="main-entrance" if main else "directory-point",
        )


def metro_entrances(pbf):
    doors = {}
    groups = defaultdict(list)
    tags = osmium.filter.TagFilter(
        ("railway", "subway_entrance"), ("public_transport", "stop_area")
    )
    for item in osmium.FileProcessor(str(pbf)).with_filter(tags):
        if (
            item.is_node()
            and item.location.valid()
            and item.tags.get("railway") == "subway_entrance"
        ):
            if (
                item.tags.get("access") not in ("no", "private")
                and item.tags.get("disused") != "yes"
            ):
                doors[item.id] = (
                    item.location.lon,
                    item.location.lat,
                    item.tags.get("ref") or item.tags.get("name"),
                )
        if item.is_relation() and item.tags.get("public_transport") == "stop_area":
            name = item.tags.get("name:fi") or item.tags.get("name")
            if name:
                groups[name].extend(
                    m.ref for m in item.members if m.type == "n" and m.ref in doors
                )
    return {
        name: [(key, *doors[key]) for key in sorted(set(ids))]
        for name, ids in groups.items()
        if ids
    }


def transit(path, pbf):
    modes = {"3": "bus", "0": "tram", "1": "metro", "2": "train", "109": "train"}
    doors = metro_entrances(pbf)
    with ZipFile(path) as feed:

        def rows(table):
            with feed.open(table + ".txt") as stream:
                yield from csv.DictReader(io.TextIOWrapper(stream, "utf-8-sig"))

        stops = {s["stop_id"]: s for s in rows("stops")}
        # A stop must actually allow boarding on a trip in this timetable edition.
        boarding = set()
        with feed.open("stop_times.txt") as stream:
            lines = csv.reader(io.TextIOWrapper(stream, "utf-8-sig"))
            header = next(lines)
            stop, pickup = header.index("stop_id"), header.index("pickup_type")
            for row in lines:
                if row[pickup] != "1":
                    boarding.add(row[stop])
        results = {}
        for key in sorted(boarding):
            s = stops[key]
            mode = modes.get(s["vehicle_type"])
            if not mode or s["location_type"] != "0":
                continue
            category = "bus" if mode == "bus" else "rail"
            station = s["parent_station"].strip()
            entries = doors.get(s["stop_name"], []) if mode == "metro" else []
            if entries:
                for osmid, lon, lat, ref in entries:
                    dest = f"hsl/{station or key}/entrance/{osmid}"
                    results[dest] = dict(
                        id=dest,
                        category=category,
                        mode=mode,
                        source="hsl-osm",
                        name=s["stop_name"],
                        ref=ref,
                        lon=lon,
                        lat=lat,
                        pointSource="entrance",
                    )
                continue
            code = s["stop_code"].strip()
            dest = "hsl/" + key
            results[dest] = dict(
                id=dest,
                category=category,
                mode=mode,
                name=s["stop_name"],
                ref=code,
                lon=float(s["stop_lon"]),
                lat=float(s["stop_lat"]),
                source="hsl",
                pointSource="boarding-point",
            )
        return list(results.values()), next(rows("feed_info"))["feed_version"]
