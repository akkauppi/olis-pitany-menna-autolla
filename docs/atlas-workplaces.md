# Espoo workplace walks and neighbourhood extracts

Workplaces can be farther away than the study square. The atlas therefore routes home-to-work trips on a separate, city-scale directed graph. The same graph supplies a fast, dated network for a selected study square. It contains **432,330 vertices and 939,174 directed links** and is downloaded once, on demand. Distances include straight connectors at both ends and are computed in whole millimetres.

The graph covers the union of Espoo’s 56 atlas district polygons with a 2 km buffer. Paths can cross into Helsinki, Kauniainen and other adjoining municipalities within that buffer. A path requiring a longer excursion can be cut off. All edge endpoints lie within the clip. Walking ways across water require a mapped pedestrian link. Ferries and public transport connections are outside the routing model.

## Source and attribution

The OpenStreetMap France Uusimaa extract carried the replication timestamp **2026-11-25T01:39:24Z**. It covers the entire study municipality. The smaller BBBike Helsinki extract ends at 24.59° E on the west and 60.35° N on the north. The graph uses projected coordinates in ETRS-GK25FIN (EPSG:3879). The district clip derives from City of Espoo district outlines used in the atlas. [OpenStreetMap France Uusimaa extract](https://download.openstreetmap.fr/extracts/europe/finland/) · [BBBike Helsinki extract boundary](https://download.bbbike.org/osm/bbbike/Helsinki/Helsinki.poly)

Walking data and the downloadable derived graph are © OpenStreetMap contributors under ODbL 1.0. Extract supplied by OpenStreetMap France. City of Espoo district data is available under CC BY 4.0. The atlas simplifies the district geometry for the source boundary and buffers it for this graph. [Download the derived graph](../public/atlas/espoo-walk.bin.gz) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) · [Espoo open data](https://www.espoo.fi/fi/paikkatiedon-avoin-data) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Walking rules

- The extractor accepts outdoor footways, paths, pedestrian ways, steps, living streets, residential and unclassified streets, eligible service roads, tracks and tertiary streets. Cycleways and larger roads require a mapped sidewalk or explicit walking permission.
- It applies foot-specific directional permissions and one-way restrictions. It excludes conditional permissions, private or restricted access, inaccessible barriers, locked nodes, driveways without explicit pedestrian permission and carriageways marked for separately mapped sidewalks. It skips indoor ways, motorroads and vehicular areas. Motor-vehicle one-way rules alone do not constrain walking.
- Closed outdoor areas explicitly tagged as pedestrian ways or footways contribute the consecutive edges of their mapped perimeter when they share an OSM vertex with a permitted walking way, directly or through an adjoining public plaza. Access restrictions, blocked vertices and walking direction apply along the perimeter. Crossing a square can therefore take longer in the model than walking diagonally across it. [OpenStreetMap pedestrian plaza mapping](https://wiki.openstreetmap.org/wiki/Tag:highway%3Dpedestrian#Squares_and_plazas)
- Vertices sharing an OSM node reference form a junction. Coincident geometry alone creates no link. Deduplicated directed edges use the projected distance between adjacent OSM vertices, rounded to millimetres after coordinate quantization to millimetres. The graph includes steps. The model has no step-free guarantee, traffic-light delay or opening-hours model.
- A home or workplace snaps to the Euclidean-nearest retained vertex within **250 m**. Equal distances use the lower graph index, which follows OSM node ID order. The 250 m bound is an explicit modelling choice to limit unsupported connectors. The chosen vertices can be in disconnected components. A missing distance means the connector or the directed walk failed under these rules. A straight connector can cross walls, water or other barriers. Neither the workplace pin nor a footprint point supplies a verified entrance.
- Both workplaces use the same city graph as every home under comparison. Their shortest walks can differ from neighbourhood service distances because the two calculations can use different graph dates, extents or local sources. The worker stores reverse shortest-path distances by workplace vertex. Profile weights and map clicks reuse them.
- The neighbourhood extractor selects all directed links with both endpoints inside the supplied projected rectangle and reindexes the incident vertices in stable order. A full coverage flag requires the rectangle to lie in the source clipping polygon. Rectangles crossing the source boundary carry a partial flag. The flag describes the extract extent. OSM completeness remains a source limitation.

## Reproduction

The builder requires Python 3.12, osmium 4.3.2, pyproj 3.7.2 and Shapely 2.1.2. Supply a local copy of the dated Uusimaa PBF. The provider’s latest URL advances over time. Exact regeneration requires the source hash below and the bundled district file. To build consciously from a newer Uusimaa edition, supply `--accept-new-snapshot`. The resulting header records the actual source timestamp and digest.

```sh
python scripts/prepare-workplaces.py /path/to/uusimaa-2026-11-25.osm.pbf --out /tmp/espoo-walk.bin.gz
cmp /tmp/espoo-walk.bin.gz public/atlas/espoo-walk.bin.gz
python scripts/audit-workplaces.py
node --test tests/workplaces.test.mjs
```

| Input or output | SHA-256 |
| --- | --- |
| Uusimaa PBF | `f11fba68897cad128759ba2f6fa4748f3e1d5f458fdac6a00a4a4cc1852a3dba` |
| District input | `8cb0a2a9617b025c1c1dfa43c632f47f287918d06ffb9ff4268bae1aa010a5c2` |
| Graph array payload | `e2bae4e941a72bb06dae67ce9c550c8bcbd56341b2dc6fd610fbdd4d7c3cf191` |
| Complete compressed asset | `a4fdd0578190e9b45ddf2088c05c9b51bad6eb15120df9e67f177c3a1b1bd794` |

To inspect the binary, decompress gzip and read the 8-byte EWALK1 magic (two trailing NUL bytes). A little-endian unsigned 32-bit header length follows, then that many bytes of UTF-8 JSON, padded with spaces to a multiple of four. The remaining little-endian arrays contain interleaved signed 32-bit easting/northing offsets in mm (2 × node count), unsigned incoming adjacency offsets (node count + 1), unsigned upstream vertex indices (edge count) and unsigned edge lengths in mm (edge count). Add the header's projected origin in metres after dividing offsets by 1,000. Graph version `espoo-walk-e2bae4e941a72bb0` identifies the array payload.

## Independent route check

The Python audit rebuilds the forward adjacency from the stored incoming graph, verifies every edge length from coordinates, brute-force snaps endpoints, and runs heap-based Dijkstra from each origin. From sampled building `B-009b4fe43e50`, the walk to Entresse Library’s Service Map point is **9,863.079 m**. The walk to Kalajärvi Library’s point is **17,021.569 m**. The worker matches both to the millimetre. A reverse-direction audit happens to produce the same distances for these particular endpoints. Both results include a 15.455 m home connector. The two workplace connectors are 16.729 m and 33.418 m. These locations are reproducible workplace stand-ins. [Entresse Service Map record](https://www.hel.fi/palvelukarttaws/rest/v4/unit/15321) · [Kalajärvi Service Map record](https://www.hel.fi/palvelukarttaws/rest/v4/unit/15365)

The pool-side entrance at Tapiola Library provides a plaza regression fixture. The mapped entrance approach runs 6.088 m along a covered footbridge. A further 6.074 m along the pedestrian plaza rim leads to the adjoining public footway. The official pool-side entrance coordinate has a 2.311 m connector to the footbridge entrance. The library also publishes a main entrance on the opposite side of the building. [City of Espoo entrance information](https://www.espoo.fi/en/culture-and-leisure/libraries/tapiola-library) · [Mapped footbridge](https://www.openstreetmap.org/way/212912837) · [Pedestrian plaza](https://www.openstreetmap.org/way/624701127) · [Adjoining footway](https://www.openstreetmap.org/way/212912858)
