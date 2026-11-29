# Public map browser check

Run `node scripts/check-city-evidence.mjs` from the repository root after installing the project’s Playwright Chromium. The command starts a local server, loads the real city files, drives the ordinary public map in English and replaces the screenshots and `checks.json`. A directory argument writes a separate run. The exported city JSON is downloaded in the browser's temporary directory and replayed with `scripts/replay-city-selection.mjs`. Use a writable `TMPDIR` with sufficient space for the full data download.

The test opens registered home `101843289C`, Kunnarlantie 46. A stored v1 relative/profile setting exercises migration. The server holds the walking graph while the test activates park importance 5, so the calculation panel must show pending and disable export. It removes park importance and sets grocery to 2 before releasing the graph. After routes draw, the exported preference and on-screen headline must match the latest settings. The fixed Everyday benchmark text must be identical before and after.

The test independently sums the selected component contributions, the scores weighted by apartments across all exported homes and the cell lower bounds. It reconstructs the complete-route apartment midrank directly from the unrounded home scores, checks the declared denominator and compares the result with the visible percentile. It checks map tooltip text, two building selections, district distribution text and the downloadable district records. At 390 px it reloads the page, verifies the restored evidence setting and headline, checks horizontal overflow and waits for routes before capturing the map.

| File | View |
| --- | --- |
| `desktop-pending.png` | Calculation details while the selected park observation is pending, 1330 × 900. |
| `desktop-evidence.png` | Selected home with range headline, recorded-candidate score, route overlays and legend, 1330 × 900. |
| `narrow-evidence.png` | Selected home after restoring the evidence view, 390 × 844. |
| `checks.json` | Check outcomes, exact selected range, reference and population, browser and source identities for this run. |

The screenshot sample covers one building, two viewport sizes and a local Chromium configuration. Its route geometry and candidate eligibility come from the same application files used to score the selection. Independent route observations and catalogue evidence are recorded separately in the missing-route and coverage audits.

In the checked edition, changing grocery importance to 2 gave this building a mapped-candidate score of 19.71 and an evidence interval of 19.71–99.18. Its conditional Espoo percentile was 9.30 among 161,117 apartments with complete recorded routes. The full-area bounds retained all 165,085 apartments. Visual inspection found no horizontal overflow at 390 px. When every route is displayed at that width, labels cluster near the lower map edge. Individual routes can be selected below the map.
