# Olis pitäny mennä autolla?

*Espoolainen hypoteesi, testattuna rakennus kerrallaan.*

Kuinka pitkälle kotiovelta pääsee kävellen? Valitse espoolainen rakennus ja katso kävelyreitit ruokakauppaan, kirjastoon, eri kouluasteille ja joukkoliikenteeseen. Liikepaikkanäkymässä voit kysyä asian toisin päin: kuinka monta asuntoa on kävelyetäisyydellä kohteesta? [Avaa kartta suomeksi](https://akkauppi.github.io/olis-pitany-menna-autolla/?lang=fi)

**Should’ve taken the car?** Explore everyday walks across Espoo. Find an address, choose a household profile, adjust the service weights or add up to two workplaces. Switch to Business locations to compare how many apartments can reach each site on foot. Selecting multiple sites counts each apartment once. [Open the map in English](https://akkauppi.github.io/olis-pitany-menna-autolla/?lang=en)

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
