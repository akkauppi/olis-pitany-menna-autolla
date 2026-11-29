# Residential access scoring decision, 29 November 2026

This is the historical research-preview decision. The public migration, current boarding-point evidence, updated Oittaa example and verification are documented in the [next-stage validation report](validation/README.md). Use the commands below for the original edition.

A personal score evaluates a home under the household’s selected priorities. The fixed Everyday benchmark evaluates the same home under one published set of priorities. The Espoo percentile will compare a score with other apartments evaluated under the same preferences and measurement edition. A change to the comparison population can move the percentile while the first two quantities stay fixed.

## First implementation

The model version is `exponential_half_distance_v1`. A measured walk of *d* metres earns a fraction 2^(−d/h), where *h* is the category’s half-credit distance in metres. The score adds 100 × normalized weight × fraction across active categories. At *h* = 500 m, walks of 0, 500 and 1,000 m give 100, 50 and 25 component points. A category’s displayed share describes its influence for a given change in component points. All calculations use unrounded values.

The illustrative benchmark `espoo_everyday_v1` gives grocery, public pharmacy, public library, bus and rail raw weights of 5, 3, 1, 2 and 1, with *h* = 500 m throughout. Its grocery share is 5/12, about 41.7%. The calculation details show effective shares in both map scopes. In the city view, opening a registered building’s calculation with `?pro=1` also shows the fixed benchmark range. Changing the personal sliders leaves that range fixed. The general map and existing JSON export still use the scoring method described in the [published memo](espoo-scoring-research-memo.md).

The pure profile API accepts per-category half distances and a group budget divided among its children. The existing school budget and presets reproduce their effective shares. Sea, lake and park continue to represent separate activities. A zero-weight category contributes nothing and requires no evidence. An all-zero profile, a positive group without positive child shares, or an active personal-place category without an included destination yields an invalid configuration.

## What a route establishes

The archive supplies nearest distances to entries accepted in the edition’s catalogue. A finite route to an accepted entry establishes a candidate under the mapped-network model. To assert an exact nearest value over the intended geography we also require adequate inventory and graph coverage. The benchmark adapter currently has neither per-origin coverage certificate. It records those fields as unknown. Its lower bound assumes that the accepted candidate and recorded route are valid. An omitted closer destination could raise the score. An unresolved origin has no score.

| Active evidence | Component interval |
| --- | --- |
| Eligible route with adequate graph and inventory | Measured utility at both endpoints |
| Eligible candidate with incomplete coverage | Measured utility to 1 |
| Unknown destination, eligibility or distance | 0 to 1 |
| Complete search certified through radius R | 0 to 2^(−R/h) |
| Certified unreachable throughout the declared model | 0 to 0 |
| Pending calculation or routing error | Separate status with active weight retained |

The result carries lower and upper contribution points, the sum at each endpoint, interval width and the share of weight with exact evidence. The binary archive’s missing-distance sentinel supplies no certificate. Parks use the four-site pilot edition. Shores remain outside the benchmark during the review of inferred access and omitted waterbodies. Schools, day care, proposed destinations and workplaces also have zero benchmark weight. The current citywide research preview evaluates registered homes in the five benchmark categories. Wider personal and pin integration belongs to the subsequent migration.

## Reproduce the Oittaa result

From the walking app repository run the following command. The optional argument is a registered building identifier. The output includes input distances, destination identifiers, coverage assumptions, weights, half-credit distances, dataset versions and per-category contributions for two profiles.

```sh
node scripts/replay-access-score.mjs --legacy 101843289C > oittaa-access.json
```

The [frozen Oittaa replay](oittaa-access-replay.json) can be compared directly with the generated JSON.

Oittaa’s bus stop is 101.963 m away. Its bus contribution is about 14.47 points. The published Everyday arithmetic gives 15.03057. Adding park importance 5 gives 23.93825 using the 570.943 m walk to Oittaan Angry Birds -puisto. Under the initial coverage policy the report gives **[15.03, 100]** and **[23.94, 100]**. The wide upper bounds expose a gap in the coverage metadata. In a sensitivity test that grants adequate coverage to the five Everyday categories alone, the park profile narrows to **[23.94, 40.02]** and 12/17 of its weight has exact evidence. That assumption is confined to the test.

Regression tests read the shipped housing, service and routing snapshots. They also reproduce the Luonnottarenpolku Family scores of 45.38 and 44.55, the apartment-weighted grid result of 50.90408, and the Aalto-yliopisto metro union of 500 apartments across catchments of 421 and 98. The historical inputs are identified in the [baseline memo](espoo-scoring-research-memo.md).

The [Espoo district comparison](district-access/README.md) tests these bounds across the residential register, including housing-matched areas, buildings with similar walks and the three scoring rules.

## Next release decision

Before replacing the city headline, attach versioned geographic coverage assessments to observations and propagate the evidence results through personal scores, pins, grid aggregates, the legend and exports. For the planned relative view, freeze a housing cohort and compare only compatible, exact, unrounded scores. Count the apartments strictly below a score plus half the apartments tied, then divide by total assessed apartments and multiply by 100. A pin contributes no population mass. Include exact zeros, publish the coverage denominator and withhold the percentile for a bounded score. Fixed raw map bands, saved-settings migration, percentile implementation, complete scenario identities and population sensitivity reporting are pending.
