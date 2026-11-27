# Why two neighbouring homes scored 74 and 39

On 27 November 2026, the Espoo map reproduced both reported values with the **Family with children** profile, a **500 m** target and the previous **strict cutoff** rule. The municipal register places the origins 27.47 m apart. Each is a detached home with one registered apartment. All seven categories have measurable walking routes from both buildings.

| Family profile, 500 m | Luonnottarenpolku 6 · 101591243V | Luonnottarenpolku 8 · 101591241T |
| --- | ---: | ---: |
| Walk to Päivättärenpolku bus stop | 138 m | 174 m |
| Walk to Silkkiniityn päiväkoti | 497 m | 532 m |
| Walk to Aarnivalkean koulu | 594 m | 619 m |
| Walk to nearest grocery | 611 m | 567 m |
| Strict cutoff · absolute access | 33.33 | 9.52 |
| Strict cutoff · Espoo comparison | 74 | 39 |
| Public gradual score · absolute access | 46.85 | 45.73 |
| **Public gradual score · Espoo comparison** | **61** | **60** |

Only the bus stop counted at both houses under the cutoff. Day care counted only at number 6. Its weight of 5 out of 21 created the entire 23.81-point absolute difference. The old citywide ranking put those two scores at 73.60 and 39.41. Both graph entry points lie on the same mapped residential street. The 24.13 m and 19.82 m straight connectors start inside the registered buildings. Neither is a surveyed entrance. [Mapped street](https://www.openstreetmap.org/way/29025841)

## How much scores can change

In the public model, a walk of length *d* to a service earns a fraction **2^(−d/L)** of its weight, where *L* is the user’s target walk. Both day-care walks now earn close to half credit. Shorter grocery access at number 8 also enters the calculation. The same function applies to workplaces using the separate commute target.

The public comparison maps absolute access values of 0, the reference midpoint, and 100 to comparison scores of 0, 50, and 100. The midpoint is the median across scored buildings, bounded to 25–75. Interpolating between these anchors limits a one-point absolute difference to at most two comparison points before display rounding. The family reference midpoint here was 31.65. Buildings with the same measured walks and weights receive the same score anywhere in the study. The comparison uses one observation per scored building. Apartment counts weight the area average.

## How common were large gaps?

The audit visited every unordered pair of registered residential origins within 50 m in projected coordinates. A building can appear in several pairs. Distances here measure separation between building origins. Scores always use walking routes. The following comparison holds the buildings, family weights, 500 m setting and walking network fixed. Both methods use their own full-city reference and the table evaluates the same **76,371 pairs** with estimates in both methods.

| Difference in Espoo comparison score | Strict cutoff with percentile rank | Public gradual model |
| --- | ---: | ---: |
| Median pair gap | 0.0 | 1.1 |
| 95th percentile pair gap | 39.4 | 5.9 |
| Largest pair gap | 97.2 | 29.6 |
| Pairs at least 35 displayed points apart | 7,524 (9.9%) | 0 |

The first three rows use unrounded scores. The last row uses the two whole numbers shown to a visitor. Across **all 85,845** nearby pairs, the older model showed 11,880 gaps of at least 35 displayed points. In 2,912 of those pairs only day care crossed the cutoff. In 4,356, one home had no route to any of the seven service categories. These are overlapping diagnostics.

The public model leaves 9,474 nearby pairs outside the comparison because at least one home has no estimate. Citywide, 2,954 homes attach to a graph vertex from which no service category can be reached, and six have no vertex within the allowed connector length. With these weights and no workplaces, 34,616 buildings receive an estimate. Missing route data is a separate map colour.

A remaining 29.6-point gap occurs between buildings 103993436Y and 103993435X. Their reference points are 34 m apart, but the bundled graph takes 1,043 m between them in either direction. That detour warrants an entrance and path check. Another example, 100569015S, attaches to an isolated two-vertex footway by Kuusiniementie. The mapped driveway leading to the public street has no explicit pedestrian permission in the frozen source, and the graph builder excludes that type of driveway. Both cases require local access evidence before changing the walking graph. [Mapped footway](https://www.openstreetmap.org/way/761685926) · [Mapped driveway](https://www.openstreetmap.org/way/761685922)

## After recovering mapped residential exits

A second housing build, `espoo-homes-96d4fe125578fdb9`, recovered 2,367 homes across Espoo. The two Luonnottarenpolku buildings still score **61 and 60** with the public family profile. Their walking distances and absolute scores are identical to the first build. More buildings now contribute to the city comparison, so strict-cutoff pro scores on the new reference display 72 and 35.

With the new reference, **84,095** pairs within 50 m have estimates at both buildings. On these same pairs the public model produced **zero** gaps of at least 35 displayed points, while strict threshold scoring produced **8,627**. The median public gap was 1.14 and the 95th percentile was 6.12. The remaining 1,750 pairs have incomplete routing evidence.

## After applying the destination review

With the reviewed destinations and three school stages, housing edition `espoo-homes-008bafd6247233f5` gives Luonnottarenpolku 6 and 8 public family scores of **62 and 61** at 500 m. Across the 84,095 pairs within 50 m with estimates at both buildings, the median comparison gap is 1.05 points and the 95th percentile is 5.78. No pair differs by 35 or more displayed points. [Destination definitions and review](walkability.md#reviewed-destinations)

## Reproduce the audit

Run `node scripts/audit-score-gradients.mjs` from the repository. Two optional building IDs select another example. The JSON records the housing, graph and catalogue versions, both directions of travel, results at all preset distances, citywide pair counts and the largest gaps. It checks each example building’s recorded nearest walks against independent forward routing over the bundled graph. The city scan uses the family profile with no workplaces or added destinations. The original measurements use housing snapshot `espoo-homes-7b91a1e992e8ef39` and graph `espoo-walk-e2bae4e941a72bb0`. The newer housing build uses the same public graph. [Audit script](../scripts/audit-score-gradients.mjs)
