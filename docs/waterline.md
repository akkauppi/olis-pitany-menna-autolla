# Espoo’s waterline at building scale

The city map and neighbourhood locator now draw the sea, islands, lakes and polygonal rivers from Syke’s **Ranta10** hydrography at 1:10,000. The previous city map intersected districts with a Statistics Finland land outline at 1:1,000,000, simplified district land to 25 m and omitted islands and inland holes under 2.5 ha. That overview geometry was visible even when the map showed individual buildings. [Ranta10 metadata and licence](https://ckan.ymparisto.fi/dataset/ranta10-rantaviiva-1-10-000)

At the selected Westend home, the earlier outline placed the building origin about 139 m beyond the depicted land. The detailed map shows the point on the peninsula. Both images show the same home, camera and 189 m walking route. Selecting the route also shows that the arrival on the public path is about 30 m from the mapped sea edge. This last measurement runs in a straight line between the path and the bank. [Westend before](waterline-westend-before.png) · [Westend after](waterline-westend-after.png)

| Points inside depicted water in Espoo | Previous outline | Ranta10 |
| --- | ---: | ---: |
| Registered residential building origins, out of 37,576 | 522 | 1 |
| Apartments represented by those origins, out of 165,085 | 1,415 | 2 |
| Walking graph vertices, out of 321,198 inside the district polygons | 5,571 | 490 |

All 522 former offshore building origins fall on land under the new geometry. One different origin, Matinkylä building 103441072S, is 0.45 m inside a mapped water polygon. At this separation, the register point and mapped shoreline alone cannot establish where the building stands relative to the physical bank. Of the 490 graph vertices in mapped water, 137 belong to at least one OSM way tagged as a bridge, tunnel or pier. The audit lists the OSM node IDs for the other 353 so a reviewer can check the crossings and banks before changing connectivity. The audit uses identical input coordinates and district membership throughout. [City and district counts](waterline-audit.json)

## Walking access and physical shore distance

The directed network supplies walking distance to a reviewed beach entrance or an eligible public path. The map draws that walk to the actual endpoint. The separate endpoint-to-shore measurement uses the same detailed water geometry that is drawn underneath. It measures the shortest distance to the shoreline of the destination’s sea or specifically identified lake. Islands count as shore. Internal boundaries between sea basins and edges of the downloaded map extent are excluded. A pictured pond can appear as water without becoming a scored lake.

We also reran destination discovery using Ranta10 in place of the OSM coast and the six matched lake outlines. The pedestrian graph, six eligible lake identities, reviewed venues, access tags, barrier rules, 35 m waterside band and 10 m approach rule were held fixed. Apartments within a 500 m routed walk to a sea arrival rose from **11,518 to 11,997**. Of these, 711 entered and 232 left the threshold. The corresponding lake count moved from **2,127 to 2,149**, with 28 entering and six leaving. A shift in the line can admit a different section of an existing path. It supplies no new evidence of permission to cross intervening land. The published walking scores retain the accepted arrival inventory. The comparison lists each added and removed arrival by ID, district, waterbody and projected coordinates for the access review. [Recalculated walking distances and examples](waterline-shore-comparison.json)

The comparisons above describe the pre-curation inventory at application commit `4d1092a`. The public release now applies the completed destination review. [Current shore and park coverage](shore-access.md#public-catalogue-after-review)

## Data and replay

The 29 November 2026 WFS extract covers the city and the full graph buffer in EPSG:3879. The builder dissolves sea-basin boundaries, clips polygons, applies 0.5 m topology-preserving simplification and stores coordinates to 0.1 m. These parameters describe storage and display. Physical shoreline accuracy also depends on survey date, construction and water level. The shipped compressed layer contains the regional source queries, canonical feature hashes, coordinate extent and matched lake identifiers. Routing and map display work offline with the bundled assets. [Downloadable geometry](../public/atlas/city-water.json.gz) · [Data notice](../public/data-sources.html)

Run the following from the walking application checkout with Python, Shapely 2, NumPy, pyproj and osmium installed. Use the PBF and graph-node sidecar corresponding to the bundled walking graph. The geometry audit can also run without the two optional source arguments, in which case it omits the OSM crossing-tag check.

```sh
python3 scripts/city_water.py --cache /tmp/ranta10-inputs
python3 scripts/audit-city-water.py --output /tmp/water-audit.json --pbf "$PBF" --node-ids "$NODE_IDS"
python3 scripts/prepare-shore-access.py "$PBF" "$NODE_IDS" --water-file public/atlas/city-water.json.gz --output /tmp/ranta10-trial.js
node scripts/compare-shore-waterline.mjs /tmp/ranta10-trial.js
node --test tests/city-water.test.mjs
```
