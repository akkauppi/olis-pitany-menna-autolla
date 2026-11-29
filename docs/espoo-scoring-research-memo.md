# How Espoo on foot scores walking access

Research memo · 29 November 2026 · Espoo citywide application · walking-map revision `bbd906b`

The worked examples below preserve the edition stated above. For the expanded definition of a shore walk, including ordinary paths in Westend and western Espoo, see the [shore-access method and updated distances](shore-access.md).

## What the app does

*Espoo on foot* is an interactive map for asking two planning questions. From a home, how far would someone walk to the places they value? From a proposed service location, how many apartments are within walking distance? The first question produces a preference-weighted score from 0 to 100. The second produces an apartment count. A resident can select a building or place a test pin, inspect the routes and change their priorities. A planner can examine a 250 m grid cell or compare the catchments of existing and proposed sites. This memo describes the default citywide map. The separate neighbourhood-study view uses its own study boundary and comparison population.

**A short explanation in Finnish**

> **Saavutettavuus** kertoo, kuinka lähellä itselle tärkeitä kohteita on kävelyverkkoa pitkin. Jos tavoitematka on 500 metriä, 500 metrin kävely antaa kohteesta puolet pisteistä ja kilometrin kävely neljäsosan. Kohteiden tärkeys määrää, kuinka paljon kukin niistä vaikuttaa yhteispisteisiin.
>
> **Suhteessa Espooseen** näyttää, miten saman paikan pisteet asettuvat Espoon rakennusten joukossa samoilla valinnoilla. Esimerkiksi Oittaan rakennus saa arjen asioinnista 15 saavutettavuuspistettä ja 29 vertailupistettä. Luku 29 ei tarkoita, että 29 prosenttia rakennuksista saisi huonommat pisteet.

## What enters the calculation

The November city snapshot contains **37,576 residential buildings and 165,085 registered apartments**. A building with a positive registered apartment count supplies one origin. Its apartments share a route and score. A test pin supplies another possible origin for inspection and contributes zero apartments to the statistics. The reference point for a building is a point inside its mapped footprint or its registered point location. [Housing and routing methods](walkability.md)

For each category, the app takes the shortest eligible **building-to-destination walk**. This includes the connection from the origin to the directed pedestrian network, the network distance and the connection to the destination. Some buildings have a mapped or inferred residential first leg. A station or beach can have several arrival points. The shortest qualifying arrival supplies its distance. Millimetres are retained for scoring even when the interface rounds to metres or tenths of a kilometre. Exact entrances and access rights can remain uncertain.

| Input | What qualifies in the citywide edition |
| --- | --- |
| Groceries, pharmacies, libraries | General food shops, including small supermarkets, public walk-in pharmacies, and public library branches. The grocery review excluded kiosks and specialist shops. A hospital-only dispensing service falls outside the pharmacy definition. |
| Schools | *Ala-aste*, *yläaste* and *lukio* have separate distances. A campus may serve several stages. Review establishes the teaching activity at the campus. Admission, catchment entitlement, teaching-language fit and available places require further evidence. |
| Day care, bus and rail | Day care uses the mapped inventory. Review of language and household eligibility was deferred. Bus stops use HSL boarding points. Rail, metro and tram form one separate category. An outdoor walk to an entrance or boarding point measures access before the transit journey. |
| Shores and parks | Three independently weighted categories cover reviewed seashores, lakeshores and parks. The shore choice admits walking alongside the water, visiting a public bathing beach or pier, or the shorter walk across either activity. Distance ends at an eligible pedestrian arrival. Park eligibility is independent of the shore choice. One waterfront park can satisfy two preferences. |
| Personal destinations | Up to two workplaces can each carry an importance and share a commute target. Enabled proposed places compete for one nearest destination in *Omat kohteet*. Giving that category positive importance with no included place leaves its weight in the denominator and its credit at zero whenever a score is available. |

The curated school, grocery, pharmacy, library and rail inventories use Espoo municipal scope. The walking graph, bus stops and day-care inputs extend into a 2 km buffer. Close to a municipal boundary, a shop across the boundary may therefore be absent from the comparison. The recreation pilot contains nine venues, four of which qualify as parks. “Lähin tarkistettu puisto” means the shortest walk among those four candidates. [Destination methods and inventories](walkability.md#reviewed-destinations) · [Curation diary](../../epic/docs/destination-curation-diary.md)

## From distance to Saavutettavuus

For each category or workplace *i*, let *dᵢ* be its nearest walking distance, *Lᵢ* its target walk, and *wᵢ* its importance (*tärkeys*). Use the same units for *dᵢ* and *Lᵢ*.

1. **Distance points** = 100 × 2^(−dᵢ/Lᵢ). A missing route earns zero distance points.
2. **Points added by the category** = distance points × wᵢ ÷ sum of all importances.
3. **Saavutettavuus** = sum of the points added, using unrounded values.

The target is a half-credit distance. With a 500 m target, 0 m earns 100 distance points, 250 m earns 70.71, 500 m earns 50, 1,000 m earns 25 and 1,500 m earns 12.5. There is no cutoff at 500 m in the public residential score. The service target can be 250, 350, 500, 750 or 1,000 m. Workplaces can use 1, 2, 3, 5 or 10 km. Fresh settings use 500 m and 3 km respectively, the Everyday profile, no workplaces and the relative map display. A returning browser can restore earlier choices.

Importance is a ratio. A category at 4 has twice the influence of one at 2. Setting a category to zero removes it from the numerator and denominator. Increasing its importance pulls the overall score towards that category’s own distance points. This can raise **or lower** the score. The four built-in presets use these starting importances.

| Preset | Grocery | Pharmacy | Library | Schools total | Day care | Bus | Rail | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Everyday errands | 5 | 3 | 1 | 0 | 0 | 2 | 1 | 12 |
| Family with children | 4 | 2 | 2 | 5 | 5 | 2 | 1 | 21 |
| Student using transit | 4 | 1 | 4 | 0 | 0 | 2 | 3 | 14 |
| Ageing in place | 5 | 5 | 2 | 0 | 0 | 2 | 1 | 15 |

The presets give zero to personal places, seashores, lakeshores and parks. Choosing a preset resets the recreation importances. Fresh school shares are equal. The Family school budget of 5 thus gives each stage 5/3. A 2:1:1 split gives 2.5, 1.25 and 1.25, preserving the denominator of 21. The shore and park controls sit together for convenience, but each adds its own importance to the denominator. These presets express illustrative priorities. The app does not estimate household preferences from observed trips. [Profile definitions and credit function](../public/atlas/service-score.js) · [Preference controls](../public/walks/controls.js)

## From Saavutettavuus to Suhteessa Espooseen

The residential map offers two readings of the same calculation. **Saavutettavuus** shows the weighted access score directly. **Suhteessa Espooseen** is the map option that displays **Espoo-vertailu** as the headline. It places that same access score on a scale calibrated using all scored Espoo buildings under the current preferences. The secondary reading shows the other value. Switching the display alone preserves the walks, weights and underlying access scores.

Let **S** be the raw access score. Find the median raw score across scored buildings, giving each building one observation. Clamp the median to the interval 25–75 to obtain the reference midpoint **A**. The public model then uses the following two expressions.

| Raw access | Espoo comparison |
| --- | --- |
| S ≤ A | 50 × S / A |
| S > A | 50 + 50 × (S − A) / (100 − A) |

Zero maps to zero, the reference midpoint to 50, and 100 to 100. The clamp limits amplification to at most two comparison points per raw point. When the median is outside 25–75, a building at the actual median can therefore have a comparison score other than 50. **A public Espoo comparison of 70 does not mean “better than 70% of homes.”** Changing preferences recomputes the reference. Zooming or selecting a pin does not. A neighbourhood study uses the scored buildings of that study as its reference.

**Map colours.** Fixed mode groups positive displayed access scores into five bands ending at 20, 40, 60, 80 and 100. Relative mode also changes the colour boundaries. It distributes positive displayed comparison values over up to five bands with roughly equal building counts, keeping ties together. The legend shows the resulting ranges. Exact zero and missing estimates have separate colours. Small positive results below one display as “<1”. Two different scores can share a colour, and the same colour under different preferences can represent different numerical ranges. For comparisons over time, report the raw score, settings and data edition alongside the colour. [Comparison transform and colour bands](../public/walks/colour-scale.js)

## Worked examples

### 1. Oittaa · changing one importance

Building **101843289C**, Everyday errands, 500 m service target, public gradual rule, no workplaces or proposed places. These are results from the bundled data after the Oittaa park correction. “Distance points” describes one category before applying its importance.

| Nearest destination | Walk in metres | Distance points / 100 | Everyday importance |
| --- | ---: | ---: | ---: |
| Lidl | 3,322.524 | 1.00 | 5 |
| Jorvin apteekki | 4,041.769 | 0.37 | 3 |
| Karhusuon kirjasto | 3,717.981 | 0.58 | 1 |
| Kellonummentie bus stop | 101.963 | 86.82 | 2 |
| Espoo rail station | 5,474.415 | 0.05 | 1 |
| Oittaan Angry Birds -puisto | 570.943 | 45.32 | 0 initially |

The bus stop alone contributes about 14.47 points (86.82 × 2 / 12). The five active categories together give **15.03**. Now give parks an importance of 5. The new score is approximately **(12 × 15.03 + 5 × 45.32) / 17 = 23.94**. The route to the park is identical in both runs.

| Quantity | Everyday | Same choices, parks at 5 |
| --- | ---: | ---: |
| Building Saavutettavuus | 15.03 | 23.94 |
| Median raw score across scored Espoo buildings | 25.50 | 18.31 |
| Reference midpoint after clamping | 25.50 | 25.00 |
| Building Espoo-vertailu | 29.48 | 47.88 |
| Citywide apartment-weighted mean raw access | 37.26 | 27.12 |

The default headline changes from **29 to 48**. On the fixed scale the same building changes from **15 to 24**. The citywide mean falls even as this building improves. With only four reviewed parks the results are sensitive to where review has taken place. In the previous catalogue the nearest accepted park for this same origin was Leimuniitty in Tapiola at 13.607 km. Adding the documented Oittaa park changed the measured distance with the origin and graph held fixed. At this building, the lake contributes through a separate input. The reviewed lakeside walk is 512.243 m and the public beach approach is 549.401 m. [Oittaa curation record](../../epic/docs/destination-curation-diary.md#29-november-2026--why-oittaa-pointed-to-a-park-in-tapiola)

### 2. Two neighbouring homes · a target versus a cutoff

Use the Family profile, 500 m target, default school shares and zero recreation importance. Two homes on Luonnottarenpolku lie about 27 m apart. Their nearest day-care walks straddle the target. Both gain public distance points for day care, and the shorter grocery walk at number 8 also counts.

| Current snapshot | No. 6 · 101591243V | No. 8 · 101591241T |
| --- | ---: | ---: |
| Day-care walk | 496.526 m | 531.946 m |
| Grocery walk | 611.034 m | 566.994 m |
| Public Saavutettavuus | 45.38 | 44.55 |
| Public Espoo-vertailu | 62.05 | 61.48 |
| Research-mode strict cutoff, raw score | 33.33 | 9.52 |

Under the strict cutoff, bus access earns full credit at both homes, and day care earns its full weight of 5 only at number 6. This creates a raw gap of 100 × 5 / 21 = 23.81 points. In the public model the raw gap is 0.83. The same geography can appear sharply divided or nearly continuous depending on how a target is formalised. [Earlier editions and nearby-pair audit](score-gradients.md)

### 3. A 250 m cell · who counts in an average

On the Everyday profile, one real cell contains building **103376566X** with 67 apartments and raw access of 51.0964, and **101474776V** with one apartment and raw access of 38.0198. Its raw cell score is **(67 × 51.0964 + 1 × 38.0198) / 68 = 50.90**. The cell colour uses this value under the selected map scale. Routing each home separately preserves the two different walks inside the cell. The same apartment-weighted averaging gives the citywide mean. The Espoo comparison reference, by contrast, gives each scored building one observation. [Aggregation implementation](../public/walks/city-scores.js)

### 4. Aalto-yliopisto metro · what the locations view counts

At a 750 m walking limit, the documented example has 421 apartments in reach of entrance A and 98 in reach of entrance B. There are 500 distinct apartments in the combined catchment. Nineteen can reach both entrances. A site’s **reach** counts apartments within the selected limit, the **combined reach** counts each apartment once across selected sites, and **additional reach** asks which apartments a new site would add. These are counts of potential walking access. The residential half-credit rule and preference weights apply to the home score. [Station catchment example](walkability.md#reviewed-destinations)

## Missing data, alternative rules and interpretation

- **A missing category walk** contributes zero when the home can otherwise be scored. Its positive weight stays in the denominator. A very long measured walk still earns gradual credit. The destination table lets a reader distinguish a measured distance from “Ei reittiä verkossa”.
- **A missing building score** appears as a dash. Cases include zero total importance, a building without a graph entry, outstanding required routes, or an enabled workplace that cannot attach to the graph. The public rule also withholds an estimate if there is no measured ordinary service or personal-place walk and no measured positively weighted recreation or workplace walk. A measured ordinary service can establish routability even if its own importance is zero. Consequently a scored zero and an unavailable estimate have different meanings.
- **Coverage of an average** is visible. Only apartments in buildings with a finite score enter the numerator and denominator. The example Everyday run includes 36,983 scored buildings and 161,663 of 165,085 apartments. An unscored apartment contributes neither zero points nor one observation to the city comparison.
- **Research mode** (`?pro=1`) additionally exposes a strict rule (full credit at or below the limit, zero above) and a linear rule (100 × max(0, 1 − d/L) distance points). Their relative displays use ranks of rounded raw scores among scored buildings, averaging tied positions and preserving zero. The public gradual mode always uses the median-based comparison described above. Record both the rule and the scale when quoting earlier results.
- **Interpretation** depends on what the data establish. A mapped walk measures potential access under the selected definitions. Capacity, prices, opening hours, walking speed, step-free access, actual travel and household satisfaction require separate evidence. Site counts measure registered apartments, not residents or customers. A low park score in an area awaiting curation is evidence to inspect the catalogue before drawing a planning conclusion.

## How to demonstrate or repeat the calculation

1. Open the citywide map and select building **101843289C** by identifier. The local preview accepts the query `?lang=fi&building=101843289C`. Select *Arjen asiointi*, a 500 m target and no workplaces. Use the public interface with a fresh browser session or record earlier custom settings.
2. Open **Miten pisteet laskettiin?** The rows show walk, distance points, importance and points added. Set *Puisto* to 5. Compare the two headline readings with Example 1, then switch between *Saavutettavuus* and *Suhteessa Espooseen*. Selecting a grid cell and opening *Tämän 250 metrin karttaruudun laskelma* exposes building scores and apartment counts.
3. For a repeatable result, save the JSON from *Lataa pisteet* and record the building ID or pin coordinates, city or study boundary, rule, distance targets, actual importances including school shares, shore activity, workplaces, proposed-site inclusion, and display mode. Preserve the code revision as well as the housing, graph and service editions. Recreation vertices are tied to the graph and can change in a code revision while the housing edition stays constant.
4. For a dissertation comparison, change one decision at a time and retain both runs. For **Represent**, record which activity and evidence qualified a destination. For **Observe**, compare the winning venue, route length, raw score, comparison score and number of scored apartments. For **Apply**, ask participants whether they interpret the difference as grounds for an intervention, for a catalogue correction, or for changing the preference assumptions. Only the first two steps have measured outcomes in the Oittaa example. Participants’ interpretations would need to be observed.

**Implementation record.** Calculations above use the standalone `olis-pitany-menna-autolla` repository at `bbd906b`, housing `espoo-homes-008bafd6247233f5`, graph `espoo-walk-e2bae4e941a72bb0` and service version `8a69ef31fdcd9fabcedb5138c8443e171c964dac2786e2fcaad8d8337ee0700a`. These identifiers let a reader reproduce the examples independently of a later deployment. The Oittaa headline values were also checked in the running browser. [Score calculation and missingness](../public/walks/city-scores.js) · [Calculation table](../public/walks/score-breakdown.js) · [Recreation destinations](../public/walks/recreation.js) · [Curation decisions](../../epic/docs/destination-curation-diary.md)
