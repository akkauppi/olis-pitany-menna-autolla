# Can the new walking score distinguish Espoo districts?

**Yes for contrasts in the recorded walks.** Matinkylä averages 48.12 Everyday points and Perusmäki 11.54. The 36.59-point gap remains above 33 points in every one-category preference test. At the other extreme, Matinkylä and Niittykumpu differ by 0.09 points and exchange places under small preference changes. Reporting a first and second place there would imply more precision than the comparison supports.

**Similar measured walks receive similar scores across district boundaries.** Among 871 cross-district pairs of buildings whose five measured walks each differ by at most 50 m, the median score difference is 0.46 points. Similar housing alone is a weaker predictor. Housing-matched districts differ by a median 6.35 points, compared with 10.03 across all pairs. Some housing peers have very different grocery access.

**The evidence ranges still overlap for every district pair.** The production research preview treats the recorded routes to accepted destinations as evidence of a minimum modeled score. Every district’s upper bound is 100 because the snapshot has no geographic completeness certificates. The default public map still colours homes and cells using the earlier score. These district aggregates exercise the new building scorer used in the research preview. Throughout this report a district score means its apartment-weighted mean **lower bound**. The rankings below describe these lower bounds for this edition. They are neither city percentiles nor a verified ordering of real-world access.

![Map of district mean lower bounds and differences for all 26 housing-matched district pairs](district-contrasts.png)

## What was compared

All 37,576 residential buildings and 165,085 registered apartments fell in exactly one of the app’s district polygons. Of 56 districts, 55 contained registered apartments. The pair comparisons use the 39 districts with at least 500 apartments, covering 161,930 apartments (98.1%). The tables also include the smaller districts and empty Ämmässuo. The cutoff controls how much a handful of buildings can influence the named comparisons.

Each building went through the production benchmark adapter and scorer with the same graph, destinations, 500 m half-credit distance and Everyday weights. Grocery, pharmacy, library, bus and rail have weights of 5, 3, 1, 2 and 1. We then averaged the score endpoints using registered apartment counts. For the six apartments with unresolved origins the building score is unavailable. For the full-area aggregate they contribute the whole possible interval [0, 100]. Across the city 161,117 apartments (97.6%) had routes in all five categories and 3,753 had none, including those six. An unmeasured category contributes zero to the lower bound. This does not certify an absence of access.

The all-apartment city mean lower bound is 36.48. Weighting each building equally gives 26.25 and changes the ordering of 107 of 741 district pairs. Restricting the average to apartments with all five routes gives 37.36 and changes 17 pairs. Espoonlahti illustrates the latter effect: 1,027 of its 10,108 apartments have no benchmark routes. Its full-stock lower bound is 40.82 and its five-route-only mean is 45.43 (10th versus 4th among the 39). That shift makes Espoonlahti a priority for checking buildings without service routes. The missing distances alone do not identify which connection failed.

## Comparable homes and comparable districts

The **building test** used the 36,938 buildings with all five routes. For each building, we looked in other districts for a match within 50 m on *each* category. We chose the smallest maximum distance difference, breaking ties by building ID, and counted each pair once. There were matches for 1,156 buildings containing 5,971 apartments. Among the 871 unique pairs the 90th-percentile gap was 1.28 points and the largest was 2.81. Each pair counts once in this test and a building can appear in several pairs. The strict matching criteria select a subset of the stock. As a mathematical check, the maximum possible change under those five distance tolerances is 100 × (1 − 2^(−50/500)), or 6.70 points. The district name plays no role in scoring.

The **district test** matched housing form before examining services. Its two inputs were apartments per occupied 250 m cell (log scale) and the fraction of apartments in one- or two-apartment buildings. We standardized both within the comparison set and took each district’s nearest neighbour by Euclidean distance, counting reciprocal pairs once. Each district has one choice, even if its nearest match is relatively distant. These descriptors capture residential intensity and housing mix. Road barriers, destinations, land use and household needs can differ within a match.

| Housing peers | Everyday mean lower bounds | What the comparison reveals |
| --- | ---: | --- |
| Laaksolahti / Latokaski | 27.49 / 28.00 | Both have about 49 apartments per occupied cell and 67% of apartments in one- or two-apartment buildings. The 0.50-point gap changes sign under the preference tests. |
| Leppävaara / Niittykumpu | 46.72 / 48.03 | Both exceed 220 apartments per occupied cell. Niittykumpu gains 4.26 contribution points on pharmacies. Other services reduce the total gap to 1.31. |
| Espoon keskus / Karakallio | 37.95 / 37.95 | Karakallio gains 7.81 points on groceries. Espoon keskus makes up almost all of this with pharmacy, library and rail access. The unrounded total gap is 0.003. |
| Järvenperä / Westend | 21.83 / 37.63 | Both have 47–48 apartments per occupied cell and about 39–40% in small buildings. A grocery lies within a 500 m mapped walk for about 8% of Järvenperä apartments and 37.3% of Westend apartments. Groceries explain 9.20 of the 15.80 points. |

Nine of the 26 housing-peer pairs were within five points and five differed by at least ten. Repeating the matching with a 250-apartment cutoff gave a peer median gap of 5.83 versus 12.43 for all pairs. With a 1,000-apartment cutoff the figures were 5.86 and 9.58. These are descriptive comparisons of the housing stock. The pairs share districts, so they cannot be treated as independent observations for a significance test.

Differences within districts are substantial. District means account for **36.1%** of the apartment-weighted variation in building lower bounds across all populated districts. The remaining **63.9%** is within districts. In Matinkylä the middle 80% of apartments span 24.3–68.6 points. In Perusmäki they span 6.8–16.1. A district average is useful context for inspecting an apartment. Individual addresses can depart considerably from it.

## Which differences survive a change of assumptions?

| Test on the same registered apartments | Result |
| --- | --- |
| Vary one positive weight or one category’s half-credit distance by ±25%, keeping the others fixed (20 alternatives) | 695 of 741 pair orderings survive every change. Two of 26 housing-peer pairs reverse. The Matinkylä–Perusmäki gap ranges from 33.57 to 38.37 points. The Matinkylä–Niittykumpu gap ranges from −0.53 to +0.69. |
| Allow each measured route to be up to 50 m shorter or longer, flooring distance at zero | For 580 of 741 pairs, including 18 of 26 housing peers, the direction survives even if every walk in the higher district gets longer and every walk in the other gets shorter. This tests endpoint-scale distance error conditional on the existing candidates. |
| Use the three scoring rules offered by the selector at 500 m | Espoon keskus / Karakallio score 37.95 / 37.95 under gradual, 29.70 / 40.14 under the strict limit, and 13.11 / 17.25 under linear. The strict limit rewards the share with a qualifying walk. Linear also distinguishes shorter walks inside that limit. |
| Give the linear curve the same half-credit distance as gradual | Linear must reach zero at **1,000 m** to award half credit at 500 m. Espoon keskus / Karakallio then score 29.91 / 35.57. Across all pairs, moving from gradual to this aligned linear curve reverses 60 orderings. With linear reaching zero at 500 m, 94 reverse. |
| Change to the existing Family, Student or Ageing profile | Relative to Everyday, 80, 68 and 40 pairs reverse respectively. Every profile comparison uses the full stock. Family adds mapped school and day-care access with the preset’s school budget. These distances do not establish eligibility or availability of a place. |
| Add importance 5 separately for sea, lake or park | Otaniemi moves from 19th to 1st with general sea access. Lippajärvi moves from 25th to 13th with lake access. Tapiola moves from 7th to 2nd with parks. The four-site park pilot makes that last result especially dependent on where curation has happened. |

These checks separate three questions. A small route error asks how much an endpoint matters. Changing the profile or curve asks what the household values. Adding a previously unrecorded venue changes the evidence. Only the last can turn an apparent difference in walking opportunities into a catalogue correction. For a side-by-side display, show the two scores under common settings, the largest category differences, the shares with measured routes and the spread across apartments. For these data, a league table of exact district access would be premature.

## Data and replay

The [district table](districts.csv) includes denominators, route coverage, each category’s contribution and 500 m reach, the apartment-level distribution, all scenario means and lower-bound rank ranges. The [pair table](district-pairs.csv) contains all 741 comparisons, the peer flag, the leading category difference and the direction checks. Signed gaps are district A minus district B. The [summary](summary.json) identifies the housing, service, graph, district and shore editions. No statistical confidence interval or independent field validation is implied by the reported evidence bounds.

From the walking app repository, rerun the audit with Node and optionally regenerate the figure with Python and Matplotlib. The scorer is cross-checked against the distance arithmetic for every building. The script also checks geographic totals, sum of category contributions, direction of the route perturbations and the building-match tolerance. [Scoring method](../access-score-migration.md)

```sh
node scripts/audit-district-access.mjs docs/district-access
python3 scripts/plot-district-access.py
```
