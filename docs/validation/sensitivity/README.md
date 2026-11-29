# Joint preference sensitivity in Espoo

The five positive Everyday weights can vary simultaneously by ±25% while each building’s recorded walks and half-credit distances stay fixed. **650 of 741 district directions persist throughout that box. The other 91 can reverse.** Of the 695 directions that survived the earlier 20 one-at-a-time weight and half-distance tests, 45 reverse here. Testing only the ten single-weight endpoints would have missed 51 of the reversals.

The result concerns apartment-weighted lower bounds on the original district audit edition, with the original uncertified coverage policy. Both weighted mean endpoints use the full housing stock, including the six apartments with unresolved origins. Geographic evidence and residential-access repairs have separate editions. The numbers here describe modeled sensitivity to a preference range. They provide no probability for a ranking or evidence about how residents value these services.

| Baseline comparison | Pairs | Reversible with joint weights |
| --- | ---: | ---: |
| Absolute gap below one point | 48 | 47 |
| Absolute gap from one through five points | 127 | 41 |
| Absolute gap above five points | 566 | 3 |
| Adjacent district positions | 38 | 30 |
| Housing peers passing the primary caliper | 15 | 4 |
| Legacy closest housing peers | 26 | 5 |
| Three decision examples from the district report | 3 | 2 |

The gap bands are descriptive. Pair positions use unrounded apartment means with district ID as tie-breaker. Matinkylä minus Perusmäki spans +33.98 to +39.20 points. Niittykumpu minus Matinkylä spans −1.99 to +1.42. Espoon keskus minus Karakallio, whose baseline is +0.003, spans −4.07 to +4.11. Their similar totals combine different grocery, pharmacy, library and rail contributions. [Pair extrema and attaining weights](district-pairs-joint.csv) · [Subgroup magnitudes and counts](joint-summary.json)

## Calculation

Each district’s five component means are on a 0–100 point scale, calculated over the same registered apartments. A minus B always follows ascending municipal district ID. Each joint gap is the mean of the five component differences under the corner’s normalized weights. The numerator and denominator are affine and the denominator stays positive, so along each coordinate the ratio is monotone or constant. Successively moving coordinates to endpoints yields extrema at corners. The implementation evaluates all 32, retains both attaining vectors and treats a gap within 1e−9 point of zero as a numerical tie. It distinguishes a boundary tie, an interior reversal and a tie throughout. The tie policy applies after normalization. Independent minimization and maximization of the signed numerator around the tolerance boundaries cross-check the classification. Two fixed interior vectors give an additional numerical check. [Scores for all districts at all corners](district-corners.csv)

Half-credit distances can have interior extrema. The 500 m and 1,000 m fixture gives its greatest gap of 25 at a shared half-credit distance of 500 m, inside the interval from 375 to 625 m. The half-credit runs evaluate the stated one-at-a-time endpoints. The aligned linear run gives half credit at 500 m and reaches zero at 1,000 m. The historical linear cutoff at 500 m and the inclusive 500 m strict limit evaluate two additional rules. The ±50 m runs shorten measured walks to a minimum of zero or lengthen them. Their 580 surviving pair directions apply conditional on the recorded candidates.

## Profile coverage and distributions

The [scenario table](scenario-coverage.json) reports 64 configurations, including the benchmark and every joint corner. Each entry contains effective percentages, curve parameters, full-stock means, exclusive route-status counts, category coverage, mean missing active weight and complete-route candidate means with exclusions. Among the 165,085 apartments, the historical Everyday profile has 161,117 complete, 215 partial, 3,747 resolved with no measured benchmark route and six unresolved. On average 2.38% of its active weight has no measured walk. The full-population floor averages 36.48 points and the complete-route candidate mean is 37.36.

Adding park importance 5 allocates **29.41%** to the four-site pilot. Actual park access outside that edition remains uncertain. The Family profile changes the meaning of coverage: it has 546 partial-route apartments and 3,416 resolved apartments without any active route. Some of the additional active destinations are schools and day care. Changes in the results combine evidence for newly activated categories with changed weights even though the denominator stays fixed.

The district [distribution table](districts.csv) includes buildings, largest-building apartment share, effective weighted-origin count, and the apartment-weighted median and 10th–90th percentile of individual lower bounds. These are building-score distribution summaries. Each household comparison should also inspect the distances and contributions. The [worked building pair](building-comparison.json) shares one benchmark and shows both evidence intervals, destinations and component differences. It was selected for having the largest gap among the earlier 871 cross-district pairs matched within 50 m on each of five routes. Those matches span 1,156 buildings, some shared across pairs. They test numerical smoothness on that selected subset. Field access and household satisfaction need independent evidence.

## Housing peers

Before calculating new score comparisons we specified a maximum Euclidean distance of **0.25** across the existing two standardized housing features, with **0.50** as a looser alternative. A distance within 0.25 limits the combined mismatch to one-quarter of a population standard deviation in this two-dimensional representation. Both log apartments per occupied 250 m cell and the apartment share in small buildings use population standard deviations across the 39 comparison districts. These are provisional study choices. The tables expose both signed standardized differences.

At 0.25, 13 of the 39 districts have no adequate peer. The remaining districts generate 15 distinct closest pairs. At 0.50 one district has no adequate peer and 25 distinct pairs qualify. The signed covariate differences explain why a pair passes or misses either criterion. The unfiltered 26-pair legacy comparison remains separately identified.

## Replay

```sh
node scripts/audit-district-access.mjs docs/validation/sensitivity --validation
node --test tests/joint-weights.test.mjs tests/district-validation.test.mjs
```

The [manifest](manifest.json) records exact asset hashes, graph and housing editions, the scorer, category order, scenario domain, numerical policy, source revision, dirty files and transitive local JavaScript source hashes. For a dirty run, [source replacements](dirty-source.json) preserve the full contents of relevant differences from the base commit. Restore those files to the listed revision to replay that execution. Numerical data tables should reproduce on identical inputs. A manifest generated on another revision will identify the executing checkout.
