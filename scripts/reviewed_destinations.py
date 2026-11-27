"""Apply the dated Espoo destination reviews to the versioned routing catalogue."""

import csv
import re

from public_destinations import digest


def school_campuses(review):
    campuses = []
    with review.open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            if (row["source_category"], row["study_scope"], row["decision"]) != (
                "school",
                "espoo",
                "accept",
            ):
                continue
            levels = []
            activities = set(row["activities"].split(" | "))
            grades = row["grades"]
            if grades:
                match = re.fullmatch(r"([1-9])[-–]([1-9])", grades)
                if not match or int(match[1]) > int(match[2]):
                    raise ValueError(
                        f"Unknown grade range for {row['source_id']}: {grades}"
                    )
                if int(match[1]) <= 6:
                    levels.append("primary")
                if int(match[2]) >= 7:
                    levels.append("lowerSecondary")
            if "lukio" in activities:
                levels.append("upperSecondary")
            names = {
                "primary": "ala-aste",
                "lowerSecondary": "yläaste",
                "upperSecondary": "lukio",
            }
            if not levels or {names[level] for level in levels} != activities:
                raise ValueError(
                    f"School activities and grade range disagree for {row['source_id']}"
                )
            campuses.append(
                {
                    "id": row["source_id"],
                    "category": "school",
                    "name": row["name"],
                    "lon": float(row["lon"]),
                    "lat": float(row["lat"]),
                    "pointSource": "node"
                    if row["source_id"].startswith("node/")
                    else "bounds-centre",
                    "schoolLevels": levels,
                    "grades": grades,
                    "address": row["campus_address"],
                    "teachingLanguages": row["teaching_languages"],
                    "evidence": row["evidence"].split(" | "),
                    "reviewed": row["checked_on"],
                }
            )
    if not campuses or len({s["id"] for s in campuses}) != len(campuses):
        raise ValueError("Expected distinct reviewed school campuses.")
    return campuses


def read_review(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def reviewed_destinations(directory, library_points, transport):
    main = directory / "destination-review.csv"
    campuses = school_campuses(main)
    sites = list(campuses)
    for row in read_review(main):
        if (
            row["source_category"] not in ("convenience", "supermarket")
            or row["decision"] != "accept"
            or row["study_scope"] != "espoo"
        ):
            continue
        if row["activities"] != "grocery":
            raise ValueError(
                f"Missing reviewed grocery activity for {row['source_id']}"
            )
        sites.append(
            {
                "id": row["source_id"],
                "name": row["name"],
                "category": row["source_category"],
                "lon": float(row["lon"]),
                "lat": float(row["lat"]),
                "address": row["campus_address"],
                "pointSource": "node"
                if row["source_id"].startswith("node/")
                else "bounds-centre",
                "evidence": row["evidence"].split(" | "),
                "reviewed": row["checked_on"],
            }
        )
    for row in read_review(directory / "pharmacy-destination-review.csv"):
        if row["decision"] not in ("accept", "add") or row["study_scope"] != "espoo":
            continue
        prefix = "directory" if row["decision"] == "add" else "source"
        sites.append(
            {
                "id": row["source_id"],
                "name": row["verified_name"],
                "category": "pharmacy",
                "source": "apteekki.fi" if prefix == "directory" else "osm",
                "address": row["address"],
                "lon": float(row[prefix + "_lon"]),
                "lat": float(row[prefix + "_lat"]),
                "pointSource": "directory-point"
                if prefix == "directory"
                else (
                    "node" if row["source_id"].startswith("node/") else "bounds-centre"
                ),
                "evidence": row["evidence"].split(" | "),
                "reviewed": row["checked_on"],
            }
        )
    directory_points = {s["id"]: s for s in library_points}
    for row in read_review(directory / "library-destination-review.csv"):
        if row["decision"] == "accept" and row["study_scope"] == "espoo":
            site = directory_points[row["source_id"]]
            sites.append(
                {
                    **site,
                    "name": row["name"],
                    "address": row["address"],
                    "lon": float(row["lon"]),
                    "lat": float(row["lat"]),
                    "pointSource": row["point_source"],
                    "reviewed": row["checked_on"],
                    "evidence": row["evidence"].split(" | "),
                }
            )
    rail = {s["id"]: s for s in transport if s["category"] == "rail"}
    for row in read_review(directory / "rail-destination-review.csv"):
        if row["decision"] != "accept":
            continue
        station = "station/" + row["mode"] + "/" + row["name"]
        original_ids = row["source_ids"].split(" | ")
        source_ids = original_ids
        # The review keeps the separately labelled A Bloc and Tietotie entrances.
        if (row["mode"], row["name"]) == ("metro", "Aalto-yliopisto"):
            source_ids = [i for i in source_ids if rail[i].get("ref") in ("A", "B")]
            if {rail[i]["ref"] for i in source_ids} != {"A", "B"} or len(
                source_ids
            ) != 2:
                raise ValueError(
                    "Aalto-yliopisto requires exactly the two reviewed entrances"
                )
        for i in source_ids:
            site = rail[i]
            if site["mode"] != row["mode"] or site["name"] != row["name"]:
                raise ValueError(f"Rail point identity changed: {i}")
            sites.append(
                {
                    **site,
                    "stationId": station,
                    **(
                        {"retiredIds": sorted(set(original_ids) - set(source_ids))}
                        if i == source_ids[0] and source_ids != original_ids
                        else {}
                    ),
                    "reviewed": row["checked_on"],
                    "evidence": row["evidence"].split(" | "),
                }
            )
    sources = {
        f: digest(directory / f)
        for f in (
            "destination-review.csv",
            "library-destination-review.csv",
            "pharmacy-destination-review.csv",
            "rail-destination-review.csv",
        )
    }
    return sites, {
        "name": "Espoo destination review",
        "files": sources,
        "reviewed": max(s["reviewed"] for s in sites),
        "scope": "Accepted Espoo school campuses, general groceries, public pharmacies, library branches and rail access points. Includes confirmed pharmacy additions.",
    }
