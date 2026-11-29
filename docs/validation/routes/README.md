# Missing benchmark routes and residential egress

The frozen routing matrix contains 638 buildings with at least one missing Everyday route, representing 3,968 registered apartments. The audit traced all five categories for every one of those buildings. For six one-apartment buildings, the 250 m origin snap failed. For the other 632 buildings, each missing category’s attached, accepted candidates lay in different weakly connected components of the published graph. The directed search exhausted that graph. Street connectivity and inventory outside the recorded model remain uncertain. Every baseline distance and nearest index reproduced under the historical inputs.

| Registered stock | Baseline buildings / apartments | Resident-egress trial buildings / apartments |
| --- | ---: | ---: |
| Five measured routes | 36,938 / 161,117 | 37,107 / 162,770 |
| One to four | 21 / 215 | 21 / 215 |
| Resolved origin, zero routes | 611 / 3,747 | 442 / 2,094 |
| Unresolved origin | 6 / 6 | 6 / 6 |
| Total | 37,576 / 165,085 | 37,576 / 165,085 |

## Espoonlahti and the controlled citywide replay

All 1,027 affected Espoonlahti apartments attach to local path fragments. An OSM service road can carry a general destination-access tag and lack a driveway subtype. Residents leaving their properties are a plausible use of these roads. The opt-in trial permits an outdoor `highway=service` with `access=destination` and no service subtype during the initial residential journey. Shared OSM vertices, plausible foot permission in the travel direction, conditions, blocked vertices and the 250 m total first-leg cap still apply. The graph used by the public after that first leg is byte-identical. Housing origins, apartment weights, destinations and preferences are held fixed. Each added first leg retains its way IDs and measured geometry.

In Espoonlahti, 82 buildings with 991 apartments gained all five routes and the floor rose from 40.82 to 44.39 over 10,108 apartments. Citywide, 169 buildings with 1,653 apartments gained all five routes. Another 23 buildings with 214 apartments had changes to existing measured routes after a different residential first leg became available. The citywide mean lower bound rose from 36.48493 to 36.84531 with the full stock in both averages. Zero-route apartments including unresolved origins fell from 3,753 to 2,100. These are sensitivity results for the residential-access assumption. The production application retains the published route edition. A resident, property manager, municipal access record or site inspection would need to confirm the first legs in question before promoting them as verified public evidence.

The model presently keeps a building’s existing network attachment when any of the nine stored service categories can already be reached. At Aalto 6 this preserves a 25.051 m route to day care and leaves the five benchmark categories missing for 24 apartments. An override that simply replaces the origin here would lose a valid route. Supporting several independently evidenced exits per building requires category-consistent distances and displayed geometry, including retaining the shorter valid local route. The other 12 Espoonlahti apartments still lacking benchmark routes are at Tyrskykuja 2, where no eligible exit is found under the trial. Check the pedestrian permission on the mapped restricted living street there.

## Verified grouped-station routing correction

A grouped destination supplied multiple actual entrances to the city routing engine. The apartment catchment calculation used all entrances, but forward walking routes and reverse multi-source distances used the marker alone. At Aalto-yliopisto metro the marker coincides with entrance A. Replay gave 421 apartments within 750 m from those distances, while the existing catchment union counted 500. The repair seeds each entrance at its measured connector cost, preserves the grouped destination identity, and draws the path to the entrance that minimizes the complete origin-to-destination walk. Duplicate entrances retain one destination and one reach count.

Over 37,576 buildings and 165,085 apartments, the grouped-station distance shortened at 36,865 buildings with 157,908 apartments. Reach within 750 m now agrees at 500. The full-stock mean lower bound for the separate one-station example, using a 500 m half-credit distance, increased from 1.042 to 1.235. This is a software correction on identical graph, origins, accepted entrance inventory and preferences. Its effect on the historic five-category Everyday route matrix is exactly zero because that preprocessing already used individual entrance records. [Controlled station result](station-entrance-repair.json)

The [changed-building table](station-entrance-changes.jsonl.gz) identifies every affected building and district by stable ID, with its registered apartment count and old and corrected walking distances in millimetres. The single-station lower-bound points before and after use the same 500 m half-credit distance. `deltaPoints` is corrected minus baseline. Summing the apartment-weighted deltas and dividing by the full city denominator of 165,085 reproduces the city mean change.

The second production fix concerns integrity. The public loader checks the matrix payload and the ordered catalogue SHA-256, edition agreement and every row’s destination join and eligibility. A corrupted negative-distance sentinel, duplicate source identifier, incompatible category or stale same-labelled catalogue now fails explicitly before scoring. On the frozen edition this changes zero building distances or apartment counts. Trial outputs have their own measurement identity.

## Independent route comparison

Six origin–destination requests were sent to the FOSSGIS OSRM pedestrian endpoint on 29 November 2026 UTC. Both engines draw on OSM. The remote service refreshes its graph separately and its responses supplied no data-version field. It snaps to walkable segments and returns a route between the snapped points. The Espoo model charges explicit origin and destination connectors. Differences can reflect graph edition, graph construction, snapping, access assumptions or chosen paths. The direct forward route was also checked against the corresponding nearest-category matrix cell whenever the selected endpoint was that cell’s winner. [FOSSGIS service description](https://routing.openstreetmap.de/about.html) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [Improve the map](https://www.openstreetmap.org/)

| Selected case | Espoo published / trial | External route | Interpretation |
| --- | ---: | ---: | --- |
| Maakravunkuja 1 to the same bus boarding point | Missing / 190.1 m | 204.4 m | A second engine found a walk. Its origin snap was 16.1 m. Resident access and exact exit still require confirmation. |
| Westernmost routed bus origin | 226.1 / 226.1 m | 213.1 m | Endpoint snapping and connector conventions differ. This one route gives no assurance about the inventory at the municipal edge. |
| Longest total residential first leg among homes with a bus route | 378.9 / 378.9 m | 372.2 m | A similar route length alone does not establish a particular entrance or right of way. |
| Largest snapped Suvisaaristo no-bus origin to the nearest attached stop by straight-line separation | Missing / missing | 2,222.5 m | External origin snapped **759.0 m**. The remote route starts beyond the Espoo connector cap and cannot resolve the water-crossing question. |
| Same origin to Aalto-yliopisto metro entrance A | 1,057.0 / 1,057.0 m | 1,064.6 m | Both engines reached the mapped endpoint. |
| Same origin to entrance B | 795.0 / 795.0 m | 739.5 m | Both chose B as shorter. The 55.5 m difference merits checking the approach and crossing geometry for exact route work. |

An independent comparison of the four sampled bus locations matched their HSL stop codes and names to OSM stop features. The coordinate separations were 10.16, 1.52, 3.37 and 7.51 metres respectively in table order. This checks agreement about which stop and its location. [Boarding-point records](../coverage/boarding-comparison.json)

The archipelago straight-line comparison selects which stop to investigate. It never enters a walking distance. Public geometry, access rights, internal station passages, service frequency and household use were not field-verified. The six cases are targeted checks rather than a representative error sample.

## Inspect or reproduce

Run from the walking-app repository. The audit rebuilds the historical matrix, asserts its payload hash and edition, reruns the alternative initial-leg rule using the bundled compressed access-path table, and routes the six fixed comparison cases. The recorded external API responses keep the comparison replay offline. A fresh external request may use a later graph.

```sh
node scripts/audit-missing-routes.mjs /tmp/espoo-route-replay
gzip -dc /tmp/espoo-route-replay/missing-buildings.jsonl.gz | head -n 1
node --test tests/route-validation.test.mjs
```

To recreate the trial access-path table from the pinned Uusimaa PBF with the repository’s Python GIS environment, build the ordered graph-node ID sidecar first. The builder checks the original source digest and binds the sidecar to the graph payload. The resulting JSON should match the decompressed bundled table. The earlier default access policy remains reproducible by omitting the trial switch.

```sh
python3 scripts/prepare-workplaces.py uusimaa.osm.pbf --out /tmp/espoo-audit-walk.gz --node-ids /tmp/espoo-audit-nodes.bin
python3 scripts/prepare-home-access.py uusimaa.osm.pbf /tmp/espoo-audit-nodes.bin --resident-service-roads --out /tmp/espoo-audit-egress.json
python3 tests/home-access-builder.py
```

The [per-building file](missing-buildings.jsonl.gz) contains one compressed JSON-lines record per missing/partial origin. Destination counts and eligibility refer to the accepted catalogue. A separate reverse graph traversal checks category reachability. Stable strong- and weak-component IDs are the lowest vertex index in the component, bound to the graph digest. `execution` describes the exhaustive replay protocol. Requests completed without a timeout. A null result identifies the supported scope of this measured graph search. It does not certify zero nearest access in the real world. Upper and lower contributions represent evidence under the historical, uncertified coverage edition. Unresolved origins have no building score, and retain [0,100] in the full-stock bounds.

The [district totals](route-summary.json) give counts by reason and status. [Changes by building](scenario-changes.jsonl.gz) retain both scores and trial access-way IDs, including changes among already complete buildings. The [strata and endpoint selection](route-sample.json), [captured external responses](external-router-responses.json) and [comparison table](external-comparison.json) document each route. The [manifest](route-manifest.json) lists the code and data digests, scenario and population. Its [source state](source-state.json) pairs the base Git commit with the relevant working-tree patch and untracked source text.
