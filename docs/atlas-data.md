# Tapiola–Otaniemi reference geography

The comparison uses the same **5,566 recorded units** in both models. Espoo reports these units in 281 building footprints whose interior points fall inside 33 selected HSY cells in Tapiola–Otaniemi. The grid model sums those records by cell and places the sum at Zroad’s representative point. The building model keeps each record at a point inside its footprint.

| Frozen input | Use |
| --- | --- |
| City of Espoo, GIS:Rakennukset, WFS response of 30 August 2026 | Building outlines and the HUONEISTOT unit count. The query returned 1,189 footprints. Of 452 in the selected cells, 281 have positive counts. Across the 33 cells, unit totals range from 4 to 797. |
| City of Espoo, GIS:Vesialueet, WFS response of 30 August 2026 | Water outlines for map context. |
| Helsinki Region Environmental Services HSY, 2025 population grid | The selected 250 m cell boundaries and Zroad’s associated representative points define the aggregation. Their published population totals 8,554 and is available as a separate contextual attribute. |
| © OpenStreetMap contributors, Zroad’s walking graph of 30 August 2026 | 17,725 vertices and 40,946 directed edges with integer millimetre lengths. |
| Zroad teaching scenario | 24 hypothetical service sites, A through X. The original geographic shortlist sought at least three choices per cell within 500 m from its grid point, with an 80 m separation rule. This selection rule can favor access from the grid points used to construct the shortlist. |

## Scope of the counts

The archived WFS returns the numeric field HUONEISTOT. The catalogue’s schema description names ASUNNOT, so the atlas identifies the field it actually reads. We treat HUONEISTOT as a proxy for dwellings and retain positive counts regardless of the building’s principal use. Of the 5,566 units, 84 occur in buildings classified principally as lodging, retail, education or another non-residential use. Occupancy, household size and demand at particular times are unknown. The different source years and unit definitions preclude dividing the HSY population into inferred building populations. [Espoo building data catalogue](https://hri.fi/data/en/dataset/espoon-rakennukset)

The residential-use sensitivity includes 263 positive-weight footprints containing 5,482 units. It uses the archived KAYTTOTARKOITUS_KOODI field and the following Finnish 2018 principal-use classes. Codes 0110, 0111 and 0112 are detached, semi-detached and terraced houses. Codes 0120 and 0121 are small and other apartment blocks. Code 0130 covers dormitory buildings and 0140 covers special-group housing. The archive contains 57 footprints with a missing class. They contribute zero units in the selected area. The JSON retains each source code, with null for a missing value, and supplies a residentialUse flag for the sensitivity filter. [Statistics Finland, building classification 2018, class 01](https://stat.fi/fi/luokitukset/rakennus/rakennus_1_20180712/code/01)

The selected cells are a previously published teaching subset. The study estimates effects on an allocation within that subset and shortlist. A different set of candidate sites, alternative route restrictions, verified entrances or broader geographic coverage could change the ordering of plans.

## Construction

1. Read pinned Zroad Git objects and verify the source SHA-256 digests before parsing. Keep the complete archived directed walking graph and source edge lengths. Retain each original projected grid point. Preserve the scenario’s original node and connector in sourceNode and sourceConnectorMm for comparison.
2. Project municipal polygons from ETRS-GK25FIN (EPSG:3879) to ETRS-TM35FIN (EPSG:3067). Project the frozen longitude/latitude grid polygons to the same system. Every selected cell is fully inside the archived municipal query bounds.
3. Compute the GEOS point-on-surface of each projected building polygon. Assign the entire source record to the cell covering that point. No footprint produces a boundary tie in this snapshot. All 1,189 building polygons are valid and have distinct geometry. All 33 cells contain positive-weight buildings.
4. Apply one snapping rule to every grid point and building point. In EPSG:3067, find the walking vertex with the shortest Euclidean distance to the point before display-coordinate rounding. Grid positions come from the source xyMm coordinates, and ties use the lowest source-array index. Add the straight-line connector, rounded to millimetres, to the directed shortest-path distance from that vertex to a candidate. In the study subset the median building connector is 14.072 m and the longest is 54.090 m. These lines can cross walls or barriers. Network permissions, usable entrances and individual mobility would need field validation.
5. For serialization, subtract the fixed EPSG:3067 origin (378000 E, 6673000 N) and round displayed coordinates to millimetres. Distances retain their computed integer millimetres. Building IDs are hashes of the persistent building identifier or, when absent, the archived exterior coordinates. No addresses or occupant records are included. All footprints remain available as map context. Only records with a selected cell and a positive count enter either objective.
6. For water display, repair the single invalid water polygon with GEOS, clip to the network extent plus a 150 m margin, and simplify polygon rings with a 0.5 m tolerance. This overlay has no role in routing.

One grid point changes snap under the common rule. For hsy-grid-11928, the nearest vertex is 5.820 m from its grid point. Only 13 graph vertices and zero candidate sites are reachable from there. The source snap at 7.626 m reached six candidates within 500 m. The cell contains 27 recorded units. This illustrates how incomplete topology and an unverified connector can affect the modelled catchment. Physical access requires separate evidence.

The machine-readable data is [geography.json](../public/atlas/geography.json). The arrays `cells`, `buildings` and `sites` refer to zero-based indices in `nodes`. Each directed edge is `[from, to, lengthMm]`. A building’s `cell` indexes `cells`, with −1 marking a context feature outside the study.

## Licences and source records

- City of Espoo publishes the building and water layers under CC BY 4.0. The atlas reprojects the geometries, selects building fields, computes interior points and simplifies the water overlay. [City of Espoo open geodata](https://www.espoo.fi/fi/paikkatiedon-avoin-data) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- © OpenStreetMap contributors. The walking graph and derived network database are available under ODbL 1.0. The full compact graph in the JSON supplies node coordinates, directed topology and distance weights. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)
- Helsinki Region Environmental Services HSY publishes the population grid under CC BY 4.0. The snapshot retains the selected cells, associated representative points and published counts. [HSY Population grid](https://hri.fi/data/en/dataset/vaestotietoruudukko) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Zroad supplies the normalized network, representative-point and candidate-selection recipe and archived source responses. Its project code uses the MIT licence. [Source archive](https://github.com/akkauppi/a-plan-that-fits/tree/7f2bdaff04bb20c43c2a44290773e91a49afe4c2) · [Normalized scenario](https://github.com/akkauppi/a-plan-that-fits/tree/63c4de71f9c584dcfb29bce90626eaa7a3aa2d29)

## Rebuild and verify

Use a Zroad checkout containing revisions `7f2bdaff04bb20c43c2a44290773e91a49afe4c2` (municipal archive) and `63c4de71f9c584dcfb29bce90626eaa7a3aa2d29` (scenario `parcel-a31a8c8e18f0a9a8635c6562`). Under the archive revision, `data/source/scenario-builder/espoo-otaniemi-coastal-v1/espoo_wfs/` contains the original GMLs and the WFS query manifest. Preparation uses Shapely 2.1.2 with GEOS 3.13.1 and pyproj 3.7.2 with PROJ 9.5.1. Run from the Epic checkout in the supplied workspace.

```sh
python scripts/prepare-atlas.py /path/to/zroad --out /tmp/atlas-geography.json
cmp /tmp/atlas-geography.json public/atlas/geography.json
```

| Artifact | SHA-256 |
| --- | --- |
| Frozen scenario JSON | `17924f19940b07e9e3407cc89be278c3c49a34c9990ceafc5a2061134f27996b` |
| Original uncompressed building GML | `4bc90a2d5b2ff196b87f23f4c0caec237e8d7be187da8c3dc858c265d34324b4` |
| Original uncompressed water GML | `ea40df8425d8549b23adf54d6f629e16838b5ff36a7c5a0549705e7447dbaa9a` |
| Prepared geography JSON | `3d7cf43c4c671b1bb960e8886297d6167ef4d1d2c858a643f2d93200f88f59d4` |

Snapshot `atlas-d3f346e9de46b8205cad888c` identifies the prepared geography. The suffix is the first 24 hexadecimal characters of SHA-256 over the compact geography payload before provenance is added. The full file hash above also covers the provenance block.

The regeneration check reproduced identical bytes. An independent check intersected every original building point against all 33 polygons and compared each assignment and source weight. A brute-force nearest-node search across all 17,725 nodes matched the indexed connectors for every weighted building and grid point. An independent forward Dijkstra found 114 eligible grid-to-site pairs and 839 building-to-site pairs at 500 m with the common snap rule. Using the retained source snaps reproduced every one of the 120 pairs and associated integer distances in Zroad’s frozen grid route table.

Independent enumeration of all 42,504 five-site plans at 500 m produced the following regression fixtures. Each cell contains the coverage computed using grid points and then building points, in recorded units. Ties on the primary score use the best secondary score.

| Weight scope | Grid-optimal sites D E F G K | Building-optimal sites B C G K N | Gain scored from buildings |
| --- | ---: | ---: | ---: |
| All recorded units | 5,225 / 3,861 | 5,159 / 4,453 | 592 |
| Residential principal use | 5,145 / 3,799 | 5,080 / 4,394 | 595 |
