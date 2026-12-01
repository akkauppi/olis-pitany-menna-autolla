# Olis pitäny mennä autolla?

*Espoolainen hypoteesi, testattuna rakennus kerrallaan.*

Kuinka paljon kävelisit viikossa eri puolilla Espoota? Kokeile esimerkkiviikkoa tai kokoa omasi. Voit vaihtaa kävelytahtia ja siirtää viikkorajaa jakaumassa. Kartta näyttää, missä viikon kävelyt mahtuvat valitsemaasi aikaan tai matkaan. Jakauman asteikolla voit verrata keskimääräisiä viikkokävelyjä alueittain. Hae osoite nähdäksesi reitit kotiovelta. Jaa kartta kopioimalla linkki. [Avaa kartta suomeksi](https://akkauppi.github.io/olis-pitany-menna-autolla/?lang=fi)

**Should’ve taken the car?** Pick an example week or set your own trips, choose a walking pace, then drag a time or distance budget across the histogram. The map shows the share of apartments within budget in each cell. Choose Histogram scale to compare average weekly walks across cells. Choose a home for its weekly total and one-way walks. Use **Share map** to copy a link with your settings and map position. [Open the map in English](https://akkauppi.github.io/olis-pitany-menna-autolla/?lang=en)

Geek mode includes household profiles, service weights, score ranges, apartment percentiles, exports and neighbourhood studies. [Open Geek mode](https://akkauppi.github.io/olis-pitany-menna-autolla/?lang=en&geek=1)

The bundled edition covers 37,576 residential buildings. It uses a directed walking network and reviewed locations for groceries, pharmacies, public libraries, three school stages and rail. Bus stops and day care have separate weights. Routing and scoring run in the browser, and the map picks Finnish or English from the browser language. [Scoring and data sources](docs/walkability.md) · [How the walking network was built](docs/atlas-workplaces.md) · [Attribution](THIRD_PARTY_NOTICES.md)

The recreation catalogue covers 319 reviewed parks and 23 mainland walking beaches, along with reviewed shore paths and approaches. [Coverage and walking distances](docs/shore-access.md#public-catalogue-after-review)

The city view reports measured walks, supported score ranges and an apartment-weighted comparison. The validation report includes case-level routing evidence, preference sensitivity, replay commands and public-view checks. [Scoring validation](docs/validation/README.md)

## Run locally

With Node.js 22 or later, run `npm start` and open [the local map](http://127.0.0.1:4173/). The bundled map works immediately. Address lookups for workplaces and optional data refreshes contact their respective public sources.

## Build and verify

```sh
npm ci
npm test
npx playwright install chromium
npm run test:e2e
```

Run `npm run build` to package the site in `dist/pages/`. All asset paths are relative, so the site works at a domain root or a GitHub Pages project URL. The Pages workflow tests and publishes pushes to `main`.
