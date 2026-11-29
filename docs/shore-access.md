# What counts as a walk to the shore in Espoo?

## Public catalogue after review

The public map uses 319 parks, 11 sea beaches and 12 lake beaches that can be reached on foot from the mainland. On the frozen 165,085-apartment edition, the directed walking-distance and catchment calculations both find 130,411 apartments within 500 m of a park, 1,913 within 500 m of a sea beach and 943 within 500 m of a lake beach. Apartments can occur in several of these counts. Park coverage remains partial.

Of the 193 inferred shore groups screened, 75 passed the desktop review, all on the sea. The published catalogue uses those groups and the three individually reviewed waterside path places at Oittaa, Otsolahti and Koukkuniemi. The 116 groups awaiting more evidence and two groups with identified access or shoreline concerns are outside this edition. For the general shore activity, which also includes beaches, the corresponding 500 m counts are 10,373 for sea and 943 for lakes. The current lake-path inventory is particularly sparse. A long recorded walk can reflect that coverage gap.

The route to Sorvalampi includes its measured 124.828 m destination lane. At southern Myllyjärvi the estimate includes 40 m from the boardwalk to the bathing grounds. The line ends at the last mapped point and the ring marks the beach. The estimate depends on this final-leg assumption. The two beaches named Myllyjärvi have different national waterbody codes. The four island beaches requiring a boat and both Kaitalampi swimming places awaiting entrance checks stay out of mainland routing.

Run `python3 scripts/prepare-reviewed-recreation.py /path/to/research/docs/curation` to rebuild the public records. The finalized research ledgers are archived at research commit `2f01890`. Each source ledger is identified by SHA-256 in the generated module. Individual venue source links are available in the route list. [Released catalogue](../public/walks/reviewed-recreation-data.js) · [Graph and coverage tests](../tests/recreation.test.mjs)

## Original discovery and pilot replay

29 November 2026 · walking-map commit `c177f5a` · shore model `espoo-shore-access-v1`

A person can reach a shore by walking to a public path beside the water or to a place where a pedestrian approach meets the waterfront. Swimming, a pier, a named attraction and a named path are optional. The distance is the shortest directed walk from a building or test pin to a qualifying graph vertex. The journey ends when the walker arrives beside the water. A railing, bank or vegetation can still separate a walker from the water itself.

*Päästä veden äärelle* accepts a shore-facing path, a qualifying path endpoint, or a reviewed public bathing place. *Kävellä rantaa pitkin* accepts the path stretches. *Käydä uimarannalla tai uimalaiturilla* uses the separately reviewed bathing inventory. A nearby park qualifies as a shore destination only where a mapped pedestrian arrival satisfies the shore criteria. Parks keep their own importance and curated inventory. The sea and lake controls are visible when the preferences selector opens. The importance of each still starts at zero.

## How the estimate is built

1. Identify the water. Use OSM coastline geometry for the sea. For lakes, use the mapped outer shore of a named waterbody in the Espoo study area matched to the municipal sources below. This edition covers Bodominjärvi, Hannusjärvi, Lippajärvi, Nupurinjärvi, Nuuksion Pitkäjärvi and Pitkäjärvi. The builder checks exact OSM way or relation IDs as well as the waterbody names. This prevents substitution of a namesake lake, ornamental pond or stormwater basin. Other genuine Espoo lakes remain candidates for future editions. [City lake inventory](https://www.espoo.fi/fi/liikunta-ja-luonto/tietoa-luonnosta/jarvet-ja-virtavedet) · [Hannusjärvi and its surroundings](https://www.espoo.fi/fi/liikunta-ja-luonto/retkelle-luontoon/luontokohteet/espoonlahden-luontokohteet) · [Nuuksio and Nupurinjärvi](https://www.espoo.fi/fi/liikunta-ja-luonto/retkelle-luontoon/luontokohteet/nuuksion-luontokohteet)
2. Find a walking route with evidence for public use. Eligible ways include paths, footways, steps, pedestrian streets and cycleways that allow walking. Require a signed or mapped walking-route relation, membership in Espoon rantaraitti, a pedestrian-access tag, or a path in a mapped park without a recorded access restriction. Honour explicit restrictions and require actual edges in the pinned walking graph. Restrict arrival points to Espoo. An unnamed path can qualify on this evidence. [Espoo’s account of Rantaraitti](https://www.espoo.fi/fi/hankkeet/espoon-rantaraitti)
3. Test where someone would actually arrive. For an **alongshore walk**, inspect consecutive edges in projected metres. Both ends and intermediate samples at intervals of at most 8 m must lie within 35 m of the same waterbody. Check for mapped obstacles between each sample and the nearest shore, and across the path edge. Split runs at failures. Keep runs at least 30 m long for which movement along successive nearest shore points totals at least 60% of the path length. Retain all their actual graph vertices, including side entrances. Draw each accepted section separately.
4. For an **approach ending at the water**, accept the terminal vertex of a qualifying mapped way within 10 m of shore, with a clear mapped gap to the water and a connected, unobstructed final edge. Its inland neighbour may be outside the 35 m band. This arrival can count for a general shore visit even where there is too little shore-facing path for a stroll. The terminal vertex can be a junction with another way.
5. Exclude bridges, tunnels, indoor ways and piers from automatic path discovery. Screen mapped private or restricted areas, gardens, marinas, buildings, fences, roads and rail lines where represented by the checked way geometries. A separate hand review can admit a public bathing pier. A mapped shore path can continue inland or onto a bridge as part of a person's journey. Those stretches confer no automatic shore credit.
6. Keep distinct places for disconnected runs. Adjacent sections sharing an actual OSM vertex can form one place within the same district, activity, waterbody and naming context. Exact access vertices drive housing distances, map routes, importance-weighted scores and apartment catchments. An apartment can count once in a place's catchment even with several possible arrivals. The site map draws the matching alongshore segments. The individual route links to the source way for its winning arrival.

The distances of 35, 30 and 10 m and the 60% direction check are working assumptions for candidate selection. They have not been calibrated against visitor judgements. A missing gate, an unmapped private plot or a tall bank can yield an optimistic estimate. An unsigned but genuinely public woodland path without permission or park evidence can be missed. This edition does not inventory open shore lawns or rock surfaces without a qualifying mapped pedestrian approach. The coastline and lake inventories, public-use evidence and walking network can each change separately.

## What changed on the same network

The previous inventory had four seashore and three lakeshore venues. The rule yields 97 connected sea path groups, 68 sea approach groups, 21 lake path groups and seven lake approach groups across 20 districts. These are catalogue entries. Different activities can share a physical arrival point. The following targeted examples use the same registered origins and pedestrian graph in both runs, the general shore activity and unrounded route lengths. Examples illustrate the reported geographic gaps and are not a random sample of residents.

| Building and water | Previous walk | Expanded walk | Evidence for the new arrival |
| --- | ---: | ---: | --- |
| 103944623B, southern Westend, sea | 1,649 m | 113 m | An unnamed, pedestrian-designated approach in Westendintien rantapuisto meets the waterside Rantaraitti at node 246116677. The alongshore and general choices reach the same junction. [Approach](https://www.openstreetmap.org/way/78517966) · [Waterside path](https://www.openstreetmap.org/way/22885059) |
| 1014164789, Espoonlahti near Kivenlahti, sea | 7,857 m | 135 m | An unnamed fine-gravel shared path with explicit pedestrian designation reaches node 1601902710. [Mapped path](https://www.openstreetmap.org/way/953926411) |
| 1027625200, Saunalahti, sea | 9,298 m | 137 m | The eligible shore-facing section of Saharannanpolku reaches node 7713174014. [Mapped path](https://www.openstreetmap.org/way/113381560) |
| 101329321S, Kaitaa, lake | 12,822 m | 565 m | A ground path with explicit pedestrian permission along Hannusjärvi reaches node 13306414265. [Mapped path](https://www.openstreetmap.org/way/972331026) |
| 101843289C, Oittaa, lake | 512 m | 457 m | A stretch of Oittaan luontopolku along Bodominjärvi is reachable before the original reviewed path. The public bathing approach still measures 549 m. [Nature trail](https://www.openstreetmap.org/way/40404914) |

Under the expanded definition, the number of registered apartments within a 500 m walk to the sea rises from **1,213 to 11,518**. The corresponding lake count rises from **1 to 2,127**. Each category counts a building's apartments once. These changes measure the effect of changing which mapped arrivals qualify. They do not establish that physical access improved between editions.

For a counterexample in the same part of Westend, the snapshot identifies a private footway on way 1356990706 and a private driveway on way 455084117. Neither supplies an inferred shore arrival. A bridge tagged as a footway on way 846955889 also stays outside the inferred inventory. [Private footway](https://www.openstreetmap.org/way/1356990706) · [Private driveway](https://www.openstreetmap.org/way/455084117) · [Bridge](https://www.openstreetmap.org/way/846955889)

The city map now uses Ranta10 hydrography to measure the gap from each mapped arrival to the physical shoreline. A controlled rerun also shows which arrivals change when the discovery rules use this alternative shoreline. [Westend maps, candidate changes and comparison](waterline.md)

## Reproduction and follow-up

Run `node scripts/audit-shore-access.mjs` in the walking-map repository to replay the housing comparisons. Regenerate the shoreline edition with the command below, using the PBF and node-ID sidecar from the walking graph build. The generator verifies the input hashes and graph alignment. It needs Python with osmium, NumPy, Shapely 2 and pyproj. [Generator](../scripts/prepare-shore-access.py) · [Replay](../scripts/audit-shore-access.mjs)

```sh
python scripts/prepare-shore-access.py /path/to/uusimaa.osm.pbf /path/to/graph-node-ids.bin
```

For a resident study, ask participants to mark the moment they would say *olen rannassa* on a promenade, at a public path end, and on a street behind waterfront plots. Record whether they meant seeing water, being beside it, being able to touch it, or walking along it. Repeat the geometry test at narrower and wider bands holding the buildings, graph and lake identities fixed. Compare arrival locations and participant explanations as well as the citywide counts.
