# Walking times and accessibility in Espoo

## Weekly walks

The public city map starts with the two-day rail routine, a steady walking pace and a 120-minute weekly budget. Each example adds the trips below to three grocery visits per week.

| Example week | Additional round trips from home |
| --- | --- |
| Rail to work · 2 days | 2 to the nearest train, metro or tram stop |
| Rail to work · 5 days | 5 to the nearest train, metro or tram stop |
| Bus to work · 5 days | 5 to the nearest bus stop |
| Shops and library | 1 to the library |
| Primary school mornings | 5 to primary school, one morning trip per weekday |
| Day-care drop-off and pickup | 10 to day care, going out from home for drop-off and again for pickup on each weekday |
| Parks and the seashore | 3 to a park and 1 to the seashore |

All standard destinations stay visible, including those with zero trips. Set their weekly counts directly or use the plus and minus buttons. Changing a destination or its frequency creates a custom week. The profile picker restores that week after trying the examples. Pace and budget apply across all profiles.

The four paces correspond to 2.4 km/h (slow stroll), 3.6 km/h (easy walk), 4.8 km/h (steady walk) and 6 km/h (brisk walk). An earlier saved speed maps to its closest pace.

Each visit uses twice the measured outbound walking distance. The weekly distance is the sum of those round trips. Weekly minutes equal kilometres × 60 / walking speed in km/h. Public transport journeys include only the walk between home and the stop.

The histogram counts registered apartments with a route for every active trip. It shows missing routes separately. The last bar collects walks beyond the labelled axis limit. Buildings and apartments on the budget line count as within budget. Cutoff, the default map colour setting, shows the share of apartments with complete routes in each 250 m cell that fit the budget. Histogram scale colours buildings by their weekly walk using the colours of the histogram bins. For each cell it uses the mean weekly walk across apartments with complete routes. A selected building or test pin uses the same calculation. Pins add no apartments to the distribution.

Switching units converts the budget. Changing speed keeps the budget in the displayed unit. Trip counts, pace, unit, budget and map colours are stored in the browser independently of Geek mode score weights.

**Share map** creates a link to the current weekly map or destination view. It records the map position, selection and settings. The default week only needs `?week=rail-two&lang=en`. Custom weeks encode the trips with positive counts. When a shared view uses a personal workplace, placed destination or test point, its location travels in the link. **Include all saved places and weekly trips** also carries unused workplaces and places, their inclusion setting, and the saved custom trip counts behind an example week. Shared maps open separately from the recipient’s saved settings. The header logo opens the recipient’s saved map.

## Scoring in Geek mode

The city map in Geek mode evaluates personal preferences and the fixed Everyday benchmark with the same building scorer. The validation report gives the measured effects of missing routes, coverage evidence and simultaneous preference changes. The earlier research memo documents the first public map and its historical comparison scale. [Current validation and replay](validation/README.md) · [Historical scoring memo](espoo-scoring-research-memo.md)

## Residential locations

For each residential building or map pin, the browser finds the nearest mapped destination in each service category by directed walking distance. Both endpoint connectors contribute to the length. Public scoring halves credit at each multiple of the chosen walking distance. At a 500 m target, a 500 m walk earns 50% and a 1 km walk earns 25%. Services use a common 250–1,000 m target. The two optional workplaces share a separate 1–10 km target. Geek mode can also reproduce the strict cutoff and the earlier linear decrease to zero at the limit.

A recorded-candidate score requires valid measured walks in every active category. A missing walk retains its original share in the evidence interval. A valid measured walk gives a conditional floor when its destination and route are accepted. A closer omitted destination can raise the score. A geographic certificate can limit that increase. Zero importance excludes an activity. Turning every importance to zero clears the personal score overlay and legend. Saved workplaces have their own importance in the same controls. An empty personal-place set with positive importance needs a settings change. While work routes are pending, the application withholds the affected result.

Everyday, family, student and older-adult presets illustrate editable preferences. The fixed comparison uses grocery 5, pharmacy 3, library 1, bus 2 and rail 1 at a 500 m half-credit distance. Selecting **Mapped walking access** displays the complete recorded-candidate value in fixed 20-point bands. **Score uncertainty** colours buildings and grid cells by the width of their possible score range. Darker brown means more uncertainty. A range of 40–70 is 30 points wide. Select a home or cell to see its endpoints. **Espoo percentile** compares recorded scores among apartments with all personally selected routes. It reports the included and full apartment counts. Each tied score receives the apartment-weighted midpoint of its tied group. A pin adds no apartments. Adding park importance 5 to Everyday gives parks 5/17 (29.41%) and changes both preferences and the evidence needed.

The optional neighbourhood research view retains the historical scoring and saved-settings interpretation. Previously saved city preferences migrate to fixed raw colours. The original study settings remain available for replay. [Historical scale](score-gradients.md)

On the Espoo map, *Päästä veden äärelle* measures the shortest mapped walk to a waterside path, a pedestrian approach ending beside the water, or a reviewed bathing place. The model derives additional shore stretches from the OSM path network, shoreline geometry and public-use evidence. The two narrower choices select walks along the shore and reviewed bathing places. Sea, lake and park importance are separate and start at zero. Each positive importance affects home and test-point scores, building colours and apartment-weighted grid colours. Each stretch or venue counts apartments once across its eligible arrivals. The park list and bathing inventory are separately curated. [Shore definition, evidence and replay](shore-access.md)

The school controls are **Ala-aste** (at least one of grades 1–6), **Yläaste** (at least one of grades 7–9) and **Lukio** (general upper secondary). Each accepted campus retains its actual grade range, address and teaching languages. One campus may serve several levels. The Schools control sets the total importance for education. New presets divide that total equally across the three stages. The family preset allocates five points overall. Expanding the group exposes relative shares. A 2:1:1 split gives the stages 2.5, 1.25 and 1.25 points. Existing stage weights keep their original influence. Legacy single school weights retain the historical integer split on migration. The walking table links to the review evidence and reports the basic-education grade range. Walking proximity does not determine admission.

## Reading the citywide map

The 27 November 2026 city register includes 37,576 residential buildings with positive HUONEISTOT counts, representing 165,085 apartments. The 250 m grid averages recorded scores and their interval endpoints over apartments in scored homes only. A valid zero participates. A tile with no scored apartments is left uncoloured. Selecting a tile shows the number included out of its registered apartments. The export keeps this cohort under `cells[].scoredHomes` alongside the original full-stock cell statistics. District and city evidence ranges continue to cover all registered apartments. Six apartments without a graph origin contribute [0,100] to the full-stock interval. Complete-case averages show included and excluded populations. A district comparison also gives the apartment-weighted median and 10th–90th percentile spread of building lower bounds. In percentile mode the map shows individual buildings. When the map is enlarged, individual home markers and local tiles show the underlying street and building geometry.

Select a cell to inspect one of its homes, click a building footprint at street scale, or choose a district and then a nearby building. The coloured routes follow the same directed graph used to compute the table. The route labels include endpoint connectors and any mapped local access leg. Click a route label below the map to isolate it. Map selections and route toggles preserve the current centre and zoom. Select it again to show the other walks. **Fit routes** frames the visible set, including long walks to workplaces. Selecting a building puts its public identifier in the page URL.

The local address search accepts Finnish and Swedish street names, house numbers and building identifiers. Several buildings can share an address. Each matching record shows its principal use and apartment count. The inspector also shows storeys, gross floor area, the routing origin, its connection length and the number of service categories reachable. Zero apartments and an unreported count are distinct. The detail layer includes buildings outside the scored sample.

For a registered home with no reachable service in any category, the model first tries an explicitly mapped destination-access way. If that fails, it tests a resident-only connection along mapped outdoor driveways and destination-access paths. Successive ways must share actual OSM nodes. Direction, blocked gates and access restrictions apply. The shortest qualifying route to the public network is fixed for the building. Its length, including the original straight connector, must be at most 250 m. The inspector labels inferred access and shows the source ways. These links are available only at the start of that home’s walks. New neighbourhood studies using the bundled graph reuse them when both vertices are present. Live street downloads and the frozen reference use their own topology.

In the November housing edition, 93 buildings use the original explicit paths and a further 2,367 buildings with 16,139 apartments use inferred first legs. At Otakuja 4 (101572353H), 16.492 m connect the registered building point to the stair vertex, followed by 48.314 m of mapped driveway to the network. Its nine measured walks include that 64.806 m first leg. Among homes still missing all service routes, 582 have no qualifying path within the search, five exceed the 250 m total once the building connector is included, and six lack an initial vertex. Resident access is an estimate. Mapped ways provide evidence of a physical route, while actual entrances, keys and access rights can differ. [Otakuja driveway](https://www.openstreetmap.org/way/485712527)

The compact housing file retains the nearest destination and walking distance in each of nine categories. Zoomed-in display geometry is rounded to metres and served in 2 km tiles. Its cartographic simplification does not change routing lengths. City business catchments can extend across district boundaries. The citywide business catalogue includes mapped services in the 2 km graph buffer, and counts only apartments in the Espoo register.

To regenerate from the city’s GIS:Rakennukset GML, use the query and source digest recorded by the [housing builder](../scripts/prepare-city-homes.py). Build the scoring archive and display tiles with the same GML file and graph.

```sh
python scripts/prepare-workplaces.py uusimaa.osm.pbf --node-ids /tmp/espoo-node-ids.bin
python scripts/prepare-home-access.py uusimaa.osm.pbf /tmp/espoo-node-ids.bin
python scripts/prepare-city-homes.py buildings.gml
python scripts/prepare-city-basemap.py buildings.gml
```

## Business locations

The catchment counts apartments in residential buildings inside the study boundary whose building-to-site walks meet the service limit. A selected set counts an apartment once even if several locations reach it. Extra reach measures apartments beyond the existing set. A selected location’s unique reach counts apartments that rely on that location alone. The map highlights the inspected catchment. Mapped services, hypothetical street vertices and manually placed sites can all be compared.

A business site just outside the square can serve apartments inside it. Apartments outside the square do not contribute to that study’s count. Compare sites using a consistent study boundary. Counts describe potential walking access. Retail demand, visits, competition and sales require other observations.

## Buildings and area setup

The **citywide map** is the default. The separate reference geography covers Tapiola–Otaniemi. New studies fetch GML features from Espoo’s public building register. A user chooses a 500, 750, 1,000 or 1,500 m square aligned to a 250 m grid in EPSG:3879. One kilometre of street and destination context surrounds it. A mapped interior point, or the register's own point for a point-only building, determines which square and cell contain the building. Source point features retain their recorded counts and have no measured footprint. [Espoo open geodata](https://www.espoo.fi/fi/paikkatiedon-avoin-data) · [Reference geography and cohort](atlas-data.md)

The register’s HUONEISTOT field takes precedence, including recorded zeros. Optional estimates apply only to missing counts in residential-use buildings. Gross floor area divided by gross square metres per dwelling gives an estimate, rounded to a whole apartment with a minimum of one. If floor area is missing, footprint area multiplied by recorded storeys can supply a proxy. With local calibration enabled, at least five residential buildings in the square with positive recorded counts and floor area supply the median of their individual floor-area-per-dwelling ratios. Otherwise the manual factor applies, initially 80 m² per apartment. Common space and mixed uses can affect these estimates. Unusable records contribute no apartments. The study retains the basis for each count and the estimation factor. Occupancy and population are outside the calculation.

## Streets, destinations and addresses

The city catalogue covers Espoo and a 2 km buffer. Day care and the walking network come from the 25 November 2026 Uusimaa OSM extract. Nodes use their mapped coordinates and polygons use bounding-box centres as entrance proxies. [Workplace graph and audit](atlas-workplaces.md) · [OSM copyright and licence](https://www.openstreetmap.org/copyright)

Public libraries come from service 813 in the City of Helsinki Service Map. The calculation uses the branch’s registered main entrance when available and its directory point otherwise. A school building can house a public branch. Helsinki Region Transport (HSL) supplies scheduled boarding points. Bus stops have their own score weight. The separate rail weight covers commuter trains, metro and trams. For metro stations with mapped street entrances in an OSM stop-area relation, each entrance is a possible destination. Otherwise a boarding point serves as a location proxy. Distances describe outdoor walking access and omit journeys inside the station. Opening hours, departures at a particular time and step-free access are outside the score. [Service Map public libraries](https://api.hel.fi/servicemap/v2/unit/?service=813) · [HSL open data](https://www.hsl.fi/en/hsl/open-data)

The district selector includes 56 Espoo districts. It uses City of Espoo district boundaries and HSY grid information to pick populated centres. The city and locator maps display Syke and MML Ranta10 water polygons. Opening a shore route shows the gap between its arrival and the mapped bank. [Waterline audit and calculation examples](waterline.md) The selected square can be moved anywhere inside a district. [District preparation and exact inputs](../scripts/prepare-districts.py)

Workplace address search sends a query to the Helsinki Metropolitan Area Service Map only when Search is pressed. Coordinates can be entered directly. Workplace coordinates, personal weights and study identifiers stay in browser storage. Exported JSON includes workplace names and locations, source details, thresholds, weight settings, individual scores, neighbourhood means and catchments. An area URL refers to the study stored in the browser that created it. [Service Map address API](https://api.hel.fi/servicemap/v2/)

## Reviewed destinations

The published review includes 88 general grocery stores, 82 school campuses, 21 public pharmacies, 16 libraries and 29 rail stations or stops. Only accepted Espoo records and confirmed additions enter the catalogue. The 62 primary, 31 lower-secondary and 12 general upper-secondary campus counts overlap. The 21 pharmacies include the directory additions Kalajärven sivuapteekki and Mankkaan OmaApteekki. One school candidate (FQ21) lacks confirmation of current teaching. The pharmacy review also identified three former branches whose register validity has ended. The four input files and their hashes are recorded in the catalogue. [Groceries and schools](destination-review.csv) · [Pharmacies](pharmacy-destination-review.csv) · [Libraries](library-destination-review.csv) · [Rail](rail-destination-review.csv)

Residential routes use the shortest walk to any retained entrance or platform. Business catchments count a station once across all its access points. At Aalto-yliopisto metro the model uses entrances A and B. At a 750 m limit these reach 421 and 98 apartments respectively, or 500 distinct apartments together. Vermo uses E0757. Bus stops and day care retain the existing 2 km buffer. Reviewed destinations use the Espoo municipal scope.

## Refreshing the data

New studies fetch buildings directly. For streets choose the bundled network or a current OSM download. The OSM refresh updates day care. Groceries, schools, pharmacies, libraries and rail access points retain the published review edition. Bus stops use the bundled HSL feed. The default snapshot is available if a refresh fails. Source timestamps accompany the data. Streets and destinations can have different dates. Missing paths or services, approximate entrances and boundary clipping affect measured access. Compare scores under the same weights, limits and data versions.

The downloadable OSM derivatives are available under ODbL 1.0. The repository includes the routing extract, service snapshots and scripts for rebuilding them. [Regional service data](../public/atlas/espoo-services.json) · [Regional preparation](../scripts/prepare-espoo-services.py) · [Reference service refresh](../scripts/refresh-atlas-services.mjs) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)

To reproduce the service catalogue, download the complete [public library response](https://api.hel.fi/servicemap/v2/unit/?service=813&format=json&page_size=250&only=id,name,street_address,location,entrances,municipality) and the [HSL GTFS archive](https://infopalvelut.storage.hsldev.com/gtfs/hsl.zip). The catalogue records the source hashes and feed version. The stop list includes boarding locations served during the feed period.

```sh
python scripts/prepare-espoo-services.py uusimaa.osm.pbf --libraries libraries.json --library-date 2026-11-27 --hsl hsl.zip
python scripts/prepare-building-register.py buildings.gml addresses.gml
```

## Proposed destination curation

A target should answer a practical question about a walk. For groceries the question is whether a person can visit the premises and buy the ingredients for an ordinary meal. For school it is whether the relevant grades are taught at the campus reached by the route.

### Start with the records that affect the map

The pre-review November catalogue contained 163 OSM grocery candidates and 162 OSM school candidates within the study and buffer. The two Espoon kuvataidekoulu entries served as the nearest school for 1,901 apartments within 500 m. IKEA Herkkutori and Wolt Market Lepuski also appear among grocery candidates. Their source tags alone tell us too little about the range of food or whether a pedestrian can shop there. [IKEA Espoo store information](https://www.ikea.com/fi/fi/stores/espoo/)

The original review inventory lists all 325 candidates, the number of apartments for which each is the nearest destination, and the number within 500 m. Start with Tapiola, then review candidates with the greatest influence across Espoo. Keep zero-count candidates in the queue because correcting a nearer site can change which one wins. Rebuild this inventory from the versioned catalogue and housing archive with the following command.

```sh
node scripts/review-destinations.mjs > destination-review.csv
```

### Decide what qualifies

| Destination | Proposed inclusion rule | Evidence and exceptions |
| --- | --- | --- |
| Everyday groceries | Public walk-in premises with a range of everyday food, including staple ingredients and fresh or chilled food. Apply the same rule to independents, international grocers and chains. | Check the specific branch’s location, customer access and offering. Send unclear cases to review. A bicycle workshop, parcel pickup counter or delivery-only warehouse cannot satisfy the rule. A fuel-station shop can qualify if its offering does. |
| Alakoulu · Primary school | The campus teaches one or more of grades 1–6. Store the actual grade range so a grade 3 search cannot select a campus serving only grades 1–2. | Use Espoo’s school directory, the school’s current campus page and Service Map records. |
| Yläkoulu · Lower secondary school | The campus teaches one or more of grades 7–9. | A grades 1–9 campus can qualify for both age groups. Where grades are split between addresses, route to the relevant campus. |
| Lukio · General upper secondary school | General upper secondary teaching takes place at this campus. | Include Finnish- and Swedish-language provision and record other teaching languages when evidenced. Vocational institutions, art schools, sports facilities and student health offices have different functions. |

Record teaching language separately from interface language. A household can choose it. Nearest campus measures walking access. School assignment, admissions and places available need separate information. In a family profile, give the household a total school weight and let it choose the stages that matter. Distribute that weight across the selected stages so adding categories cannot silently triple the influence of education.

Aarnivalkean koulu, Tapiolan koulu and Tapiolan lukio make three useful pilot records. Pohjois-Tapiolan koulu tests how to resolve conflicting evidence. Its Service Map entry specifies grades 7–9 in its service tags, while the school describes teaching grades 1–9 in the building. Check campus-level evidence and retain the dated decision. Espoo’s Swedish school and gymnasium listings also belong in the initial coverage audit. [Espoo comprehensive schools](https://www.espoo.fi/en/childcare-and-education/basic-education/comprehensive-schools) · [Pohjois-Tapiolan koulu](https://www.espoo.fi/fi/kasvatus-ja-opetus/perusopetus/peruskoulut/pohjois-tapiolan-koulu) · [Service Map record and services](https://api.hel.fi/servicemap/v2/unit/15302/?include=services&format=json) · [Esbo gymnasieutbildning](https://www.espoo.fi/sv/fostran-och-utbildning/svensksprakig-gymnasieutbildning/gymnasieutbildning)

### Maintain one reviewed catalogue

1. Import source candidates with their original IDs. Give each physical venue a stable local ID, a public entrance and one or more activities. Co-located services can share a door while retaining independent eligibility.
2. Store review decisions in Git with the activity, decision, evidence URL, checked date and reason. Support accepting, excluding, merging duplicates, correcting a location and flagging an unresolved candidate. A source refresh should flag material changes in address, access, grades or operation for review. It should preserve existing decisions and their history.
3. Route to accepted destinations in both residential and business views. In the inspector show the basis for inclusion and the point used for routing. Flag incomplete coverage so a missing verified destination can be distinguished from a confirmed long walk.
4. Pilot the new school categories and grocery decisions in Tapiola. Check known positives, a co-located library and school, a grades 1–9 campus, a specialist art school, an independent grocer, a delivery-only venue and a bicycle workshop. Compare old and new nearest destinations, distances and affected apartment counts before releasing a rebuilt citywide snapshot.
5. Publish the reviewed JSON and precomputed distances as static assets. Reviewing and rebuilding happen locally. The browser needs no store-directory scrape or remote routing request.
