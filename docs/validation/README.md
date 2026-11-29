# What the next scoring validation established

The public Espoo city map and the research preview now use one residential scorer. For Everyday, a complete set of recorded walks earns an apartment-weighted average of **37.36** across **161,117 apartments**. The city’s supported range is **36.48–97.96** across **all 165,085 apartments**. The first number answers a question about homes with five measured walks. The interval includes unknown routes, uncertain coverage and six unresolved origins. All statements about the floor assume accepted destinations and valid walking routes.

| Question | Result on the November 2026 edition | Reproducible evidence |
| --- | --- | --- |
| Why are routes missing? | All 638 affected buildings were traced. Six origins failed attachment. For 632 attached origins, the accepted missing-category destinations lie outside the origin’s weak graph component. | [Building records, controlled egress trial and independent route comparisons](routes/README.md) |
| Did the routing code have a demonstrable defect? | Grouped-station queries now consider every entrance. Aalto-yliopisto’s 750 m catchment reconciles at 500 apartments across routing paths. The marker-only calculation gave 421. The ordinary Everyday matrix already included each entrance. | [Controlled change in station distances and scores](routes/station-entrance-repair.json) |
| Can residential first-leg assumptions explain Espoonlahti? | Allowing one additional mapped destination-access road class recovered five walks for 991 of its 1,027 affected apartments. This is a versioned trial. Published residential first legs stay in the public model. | [Trial changes and prerequisites](routes/route-summary.json) |
| How much can personal weights change pair order? | 650 of 741 district lower-bound directions survive every simultaneous ±25% weight change. Of the 695 pairs passing all 20 individual weight and distance tests, 45 can reverse inside the weight box. | [All extrema, attaining weights, subgroups and peer diagnostics](sensitivity/README.md) |
| Which upper bounds can we improve? | Regional HSL boarding coordinates and a conservative geometric lower bound narrow 164,962 apartments across 37,569 buildings. No new exact nearest route is certified. | [Coverage records, comparison and reproducible geometric bound](coverage/README.md) |
| What does a building comparison explain? | Similar totals can conceal different contributions. Espoon keskus minus Karakallio ranges from −4.07 to +4.11 points across the weight box. Individual homes in each area also differ. | [District distribution and concentration](sensitivity/districts.csv) · [Worked building pair](sensitivity/building-comparison.json) |

## Implications for the research diary

Espoonlahti contains 6.12% of the registered apartments and 27.36% of apartments with no measured Everyday routes. Excluding buildings with incomplete routes therefore changes which places a comparison represents. The residential-egress trial isolates one modelling choice from the housing count and destination list. Its large local effect identifies where checking access rights would have the most value.

The bus evidence illustrates a second kind of curation finding. A regional list of boarding points can rule out some extremely short walks while leaving the actual nearest walk uncertain. For shore or park access, the equivalent evidence needs an explicit definition of a usable destination, its accessible extent or entrances and a geographically bounded search for omissions. A collection of attractive, verified examples can support a provisional score while leaving that last question open.

Of 48 pairs with a baseline gap below one point, 47 can reverse under simultaneous weight changes. Reading the component contributions and the spread among buildings is especially important for those pairs. The one-point band is a descriptive choice. [Preference results by initial gap](sensitivity/joint-summary.json)

## Reading and reproducing a public result

The default value is access to recorded destinations when every active walk is measured. The separate interval describes supported nearest access. Unknown active categories keep their weights. Area intervals keep the full registered apartment denominator, including unresolved origins. Building, grid, district, legend, tooltip and exported values use that interpretation. Fixed raw bands and an ochre interval style distinguish map values. The optional city comparison uses apartment-weighted midranks for complete recorded-candidate scores under the selected profile. The legend names the conditional cohort and its full-stock denominator. Zero-apartment test pins can be compared with this distribution.

Open a home’s calculation to inspect its walks, normalized shares, contribution ranges and immutable Everyday benchmark. Keep a second home for a common-profile comparison, or open the district comparison for a spread of individual building floors. The four-site park pilot and reviewed shore candidates remain available under personal preferences. An absent pilot site supplies no evidence of actual scarcity. The neighbourhood study link retains the historical calculation and reference. Store exports from different schemas with their original interpretation.

The browser export records its source and data digests, measurement, preference and reference IDs, full population, selected observations and result. The selection replay rejects incompatible inputs and reproduces the selected contribution table. A content digest identifies runtime code even between commits. The release packaging step regenerates it. For a local source change, refresh the development manifest before exporting.

```sh
node scripts/scoring-build.mjs
node scripts/replay-city-selection.mjs --example 101843289C > /tmp/oittaa.json
node scripts/replay-city-selection.mjs /tmp/oittaa.json

node scripts/audit-district-access.mjs /tmp/espoo-historical
node scripts/audit-district-access.mjs /tmp/espoo-joint --validation
node scripts/audit-missing-routes.mjs /tmp/espoo-routes
node scripts/audit-coverage-evidence.mjs /tmp/espoo-coverage
npm test
npm run test:e2e
node scripts/check-city-evidence.mjs /tmp/espoo-visual
```

The bundled historical Oittaa export replays at app commit `971718c`, which contains both its runtime and evidence files. The commands above generate an equivalent example for the current runtime.

The historical district tables retain their original coverage and can be byte-compared against the original report. The sensitivity table holds suitabilities and housing fixed while changing preferences. The coverage run changes only the evidence about attainable upper bounds. The egress trial changes only permitted residential first legs. The three audit directories retain separate source and data manifests. [Original district audit](../district-access/README.md) · [Historical replay source and checksums](historical-replay.json) · [Public Oittaa replay](public/oittaa.json) · [Public browser checks](public/visual/checks.json)

## Evidence still needed

- Confirm residential egress at the affected properties using a site inspection, a property manager or municipal access records. At Aalto 6 verify an exit that preserves the measured day-care walk. At Tyrskykuja 2 verify permission along the restricted living street. Verify an accessible landing and path separately for offshore cases.
- Verify the physical stop or boarding position, public access, graph links and shorter alternatives where an exact nearest bus claim is needed. The regional scheduled-stop geometry supplies a one-sided bound. Six independent router requests and four stop-coordinate checks have the specific scopes recorded in the route and coverage reports.
- Obtain geographically bounded inventories and verified shorter-route exclusions for grocery, pharmacy, library, rail, schools, shore access and parks before tightening their current bounds. Shore paths need an accessible connection and plausible public access. A usable public park requires its own curated extent and entrances.
- Household preferences need independent observations or elicitation. The sensitivity results describe the stated model and domain. They provide no sampling probabilities, preference estimates or validation of resident satisfaction.

## Verification record

The three research audits and historical replay used source revision `e794733`. The public scenario and responsive browser check used `f50aebb`. The later change records the school budget and destination-eligibility policy in the appropriate replay identities. It leaves the audit inputs and benchmark arithmetic intact. Each manifest gives the full Git identifier and content hashes.

| Check actually run | Outcome |
| --- | --- |
| Historical audit followed by byte comparisons of both CSVs and the summary JSON | All three matched the historical district edition. |
| Missing-route, joint-weight and boarding-evidence audit commands above | Output checksums verified for all 17 registered result files. The case tables contain 638 missing-route buildings and 36,865 changed Aalto station distances. |
| `npm test` | All 90 JavaScript tests passed. |
| `PYTHONPATH=/dev/shm/espoo-shore-deps python3 tests/home-access-builder.py` | All six residential first-leg builder tests passed in the available GIS environment. |
| `npm run test:e2e` | Packaged GitHub Pages navigation, Finnish and English, two workplaces, site editing, neighbourhood replay and the city map passed. |
| `node scripts/check-city-evidence.mjs` | Desktop and 390 px controls, delayed routes and changing weights, export replay, a tooltip, district spreads and apartment midranks reconciled. |
| Public Oittaa replay | Recorded score 15.0305716864. Supported interval 15.0305716864–99.3876982337. The example and tested browser share the same runtime content digest. |

The local implementation is prepared for the existing Pages workflow. Publication takes place on a push to the remote main branch.
