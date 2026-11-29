# Local boarding-point evidence

The Everyday benchmark’s **full-stock interval is 36.48–97.96** on the November housing and service edition. With the original uncertified coverage policy it was 36.48–100. The recorded-candidate mean among the 161,117 apartments with all five routes is 37.36 under both policies. The calculation continues to include the other 3,968 apartments in both full-stock bounds.

We narrowed the interval for **37,569 buildings containing 164,962 apartments**. Six one-apartment unresolved origins retain [0,100] in the aggregate. At one further building (117 apartments), proximity to a GTFS coordinate left no positive conservative exclusion radius. No exact nearest-access score was newly established. Each affected origin, certified minimum distance, recorded route if present, old/new benchmark endpoint and difference is available in the [compressed CSV](narrowed-origins.csv.gz). [Full-stock results](coverage-summary.json)

## What this evidence supports

For the bus category the target is a boarding coordinate in the published HSL timetable edition, wherever the HSL region extends. The frozen feed contained 7,727 records with bus vehicle type and stop location type, covering 7,718 distinct projected metre coordinates. This superset includes stops without qualifying pickup. Using every such coordinate covers all possible destinations under the edition’s eligibility rule even at Espoo’s boundary. We checked the identifiers and coordinates of all 2,237 bus entries in the app catalogue against these source records. The input hash, date, category definition, known exclusions and graph/service editions accompany the [generated certificate index](../../../public/walks/boarding-evidence-data.js). [HSL source](https://infopalvelut.storage.hsldev.com/gtfs/hsl.zip)

At each resolved origin we find the distance *D* to the closest coordinate in the regional superset, in the same projected metre coordinates used for walking distances. All those points lie outside the open disk with radius *D*. The GIS data are quantized, so the certificate uses the smaller radius **max(0, floor((D − 2) × 2/3)) metres**. The 2 m margin covers rounding endpoint positions to projected metres and sub-millimetre endpoint connector losses. The model rounds projected edge lengths to integer millimetres and clamps positive edges to at least 1 mm. Every such edge retains at least two thirds of its Euclidean length. The triangle inequality therefore supplies a conservative lower limit on the length of any modeled walk to these boarding coordinates, including a hypothetical shorter pedestrian connection. This step uses geometry solely to exclude distances shorter than a limit. The measured bus walk, the floor and the list of reachable destinations still come from pedestrian routing.

A route to a verified accepted candidate gives its utility as the lower endpoint, conditional on the validity of that route and destination. The bus upper endpoint here is the utility at the certified conservative radius. If the route is missing, the lower endpoint remains zero while the geographic certificate can still limit the upper endpoint. A disputed route or entrance invalidates its candidate lower-bound evidence and the scorer returns the broader interval. The runtime checks category, eligibility definition, origin ID and coordinates, CRS and graph/service editions. A serialized published certificate is reconstructed from its source coordinates and checked before use. Pins can be queried without entering the population reference.

The scorer also accepts a separately reviewed origin-specific certificate of the minimum possible distance to omitted candidates. This can certify the recorded candidate as nearest when it lies within that radius **and** the shortest route to the recorded set has adequate routing evidence. Where omissions alone may be closer, the upper endpoint is the larger of the recorded utility and the utility at the certified radius. The synthetic tests exercise this case. The current published records only certify geographic exclusion for the full HSL coordinate superset. The four-site park pilot, shores, groceries, libraries, pharmacies and rail retain their separate coverage limitations.

The bus bound concerns this timetable’s published stop coordinates. Unpublished or relocated stops, differences between the point and the physical boarding area, a blocked crossing, seasonality, bus frequency and eligibility for another service require different evidence. A field check at the actual entrance or crossing remains necessary wherever access rights or geometry are disputed.

## Independent source comparison

For the four bus endpoints in the stratified routing audit, we looked for an OSM bus-stop or public-transport platform node with the same stop code. The OSM regional extract and HSL timetable are separate published records and may share upstream information. All four names and stop codes matched. Coordinate differences were 10.16 m at Espoonlahti (M), 1.52 m at Kivilammentie, 3.37 m at Vesirattaanmäki and 7.51 m at Bosund. The matches describe endpoint representation. For the island-barrier case the matching stop on the other side of the water supplies no evidence of a walk from the home. [Stop-by-stop evidence](boarding-comparison.json) · [Routing sample including two metro entrances](../routes/route-sample.json)

## Reproduction

The archive builder requires the exact regional HSL ZIP identified by the service catalogue. The external comparison uses the PBF with the catalogue’s source hash and the existing GIS environment with osmium and pyproj. The node audit uses committed inputs. The manifest records source and data digests, the base Git revision, relevant dirty/untracked source state, the deterministic bounds policy and its housing denominator. [Run manifest](manifest.json) · [Executed source changes](executed-source.json.gz) · [Oittaa replay](oittaa-replay-v2.json)

```sh
node scripts/prepare-boarding-evidence.mjs ../epic/artifacts/curation/2026-11-27/sources/hsl.zip
python3 scripts/check-boarding-source.py ../epic/artifacts/curation/2026-11-27/sources/uusimaa.osm.pbf docs/validation/coverage/boarding-comparison.json
node scripts/audit-coverage-evidence.mjs
node scripts/replay-access-score.mjs 101843289C
node scripts/replay-access-score.mjs --legacy 101843289C
node --test tests/access-score.test.mjs tests/coverage-evidence.test.mjs
```
