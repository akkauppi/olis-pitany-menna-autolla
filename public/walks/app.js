import { lang, t, bindLanguageSwitch } from '../atlas/i18n.js';
import { installAreaPicker, loadGeography, appURL, areaId } from '../atlas/area-picker.js';
import { prepare, cohort } from '../atlas/model.js';
import { project, unproject, extent, geographicBox, footprintArea, inside } from '../atlas/spatial.js';
import { makeServiceScorer, homeScore, measuredWalk, walkCredit } from '../atlas/service-score.js';
import { readSource } from '../atlas/source-requests.js';
import { parseServices } from '../atlas/walk-source.js';
import { studyServices, serviceGroups, groupStations } from '../atlas/service-catalogue.js';
import { makeColourScale, residentialScale } from './colour-scale.js';
import { colourKey, displayScore, scoreReading, showRating } from './colour-key.js';
import { scoreMap } from './map.js';
import { showCalculation } from './score-breakdown.js';
import { setupJobs } from './jobs.js';
import { walkingPaces } from './weekly-walks.js';

import {
  $,
  fmt,
  labels,
  cats,
  options,
  reading,
  getSaved,
  putSaved,
  download,
  tableHeader,
  rowInto,
  settings,
  geekMode,
  otherModeURL,
  profileControls,
  readingLink,
  destinationName,
  destinationCell
} from './controls.js';
import { routeOverlay, routeStyle, routeCategory } from './routes.js';
import { cityRoutes } from '../atlas/workplaces.js';
const cityView = !areaId() && new URL(location.href).searchParams.get('view') !== 'reference';

const modeURL = new URL(location.href);
if (modeURL.searchParams.has('pro')) {
  if (!modeURL.searchParams.has('geek') && geekMode) modeURL.searchParams.set('geek', '1');
  modeURL.searchParams.delete('pro');
  history.replaceState(history.state, '', modeURL);
}

let picker;
function copy() {
  document.documentElement.lang = lang;
  const headline = t('Should’ve taken the car?', 'Olis pitäny mennä autolla?');
  document.title = headline + ' · ' + t('Espoo on foot', 'Espoo jalan');
  document.querySelector('meta[name="description"]').content = t(
    'Measure access to services, homes and workplaces on the Espoo walking network.',
    'Mittaa kotien, palvelujen ja työpaikkojen saavutettavuutta Espoon kävelyverkossa.'
  );
  $('brand').ariaLabel = t('Espoo on foot', 'Espoo jalan');
  $('headline').textContent = headline;
  $('options-label').textContent = t('Map settings', 'Kartan valinnat');
  const compactLayout = matchMedia('(max-width: 760px), (max-width: 900px) and (min-height: 501px)');
  const mapOptions = $('map-options');
  let mobileOpen = false;
  const syncLayout = () => {
    mapOptions.open = !compactLayout.matches || mobileOpen || mapOptions.contains(document.activeElement);
  };
  syncLayout();
  compactLayout.addEventListener('change', syncLayout);
  mapOptions.addEventListener('toggle', () => {
    if (compactLayout.matches) mobileOpen = mapOptions.open;
  });
  $('method').ariaLabel = $('method-label').textContent = t('Methods', 'Menetelmät');
  $('views').ariaLabel = t('Map view', 'Karttanäkymä');
  $('area-button').textContent = t('Define study area', 'Rajaa tutkimusalue');
  bindLanguageSwitch($('language'));
  $('data-sources').href = './data-sources.html?lang=' + lang;
  if (geekMode) {
    $('area-button').hidden = false;
    picker = installAreaPicker($('area-button'), { scoring: true });
  }
  const scopeUrl = appURL('./');
  scopeUrl.searchParams.delete('area');
  $('scope-link').hidden = cityView && !geekMode;
  if (cityView) scopeUrl.searchParams.set('view', 'reference');
  const version = $('version-link');
  version.hidden = !cityView;
  version.textContent = geekMode ? t('My week','Oma viikko') : t('Geek mode','Nörttitila');
  version.href = otherModeURL(location.href);
  $('scope-link').href = scopeUrl;
  $('scope-link').textContent = cityView
    ? t('Legacy Tapiola–Otaniemi reference study', 'Tapiola–Otaniemen aiempi vertailumalli')
    : t('← All of Espoo', '← Koko Espoo');
  const entries = {
    subtitle: t('See where you can walk from a home in Espoo.', 'Katso, mihin kodista pääsee kävellen Espoossa.'),
    'homes-mode': t('Homes', 'Asuminen'),
    'sites-mode': t('Destinations', 'Kohteet'),
    'rule-help-title': t('Which rule fits my question?', 'Minkä pisteytyksen valitsen?'),
    'rule-smooth-help': t('Gradual suits everyday walks when a longer walk is still an option. The target earns half credit, twice the target earns a quarter.',
      'Liukuva sopii arkikävelyihin, kun pidempikin matka käy. Tavoitematkalla saa puolet pisteistä ja kaksinkertaisella matkalla neljäsosan.'),
    'rule-threshold-help': t('Within the limit suits a firm maximum. Every walk up to and including the limit earns full credit. Longer walks earn zero.',
      'Rajan sisällä sopii ehdottomaan enimmäismatkaan. Kaikki enintään rajan mittaiset kävelyt saavat täydet pisteet. Pidemmistä saa nolla.'),
    'rule-decay-help': t('Linear suits a fixed maximum when shorter walks are preferable. Halfway to the limit earns half credit. At the limit and beyond, credit is zero.',
      'Lineaarinen sopii, kun kävelyllä on enimmäismatka ja lyhyempi matka on parempi. Puolivälissä saa puolet pisteistä. Rajalla ja sen jälkeen pisteitä saa nolla.'),
    'limit-label': t('Service walking limit', 'Palvelumatkan raja'),
    'profile-label': t('Living situation', 'Elämäntilanne'),
    'settings-label': t('What matters nearby?', 'Mitä haluat lähelle?'),
    'priority-help': t('0 = off · 5 = most important', '0 = ei pisteissä · 5 = tärkein'),
    'calc-title': t('How was this score calculated?', 'Miten pisteet laskettiin?'),
    'cell-title': t('Calculation for this 250 m grid cell', 'Tämän 250 metrin karttaruudun laskelma'),
    'calc-category-label': t('Change a destination’s importance', 'Muuta kohteen tärkeyttä'),
    'calc-importance-label': t('Importance (0–5)', 'Tärkeys (0–5)'),
    'rule-label': t('How distance earns points', 'Etäisyyden pisteytys'),
    'home-list-label': t('Inspect a residential building', 'Tarkastele asuinrakennusta'),
    'drop-home': t('Test a point on the map', 'Testaa karttapistettä'),
    'category-label': t('Type of place', 'Kohdetyyppi'),
    'site-label': t('Inspect location', 'Tarkastele kohdetta'),
    'name-label': t('Name for a new point', 'Uuden pisteen nimi'),
    'drop-site': t('Place a new point', 'Lisää piste kartalle'),
    'home-title': t('Walks from here', 'Kävelymatkat tästä'),
    'rank-title': t('How many apartments are within walking distance?', 'Kuinka monesta asunnosta kohteeseen voi kävellä?'),
    'rank-description': t(
      'Reach counts the apartment weights at buildings that can walk to each point. Extra reach counts units it would add to your selected set.',
      'Saavutettavuus kertoo, kuinka monesta asunnosta kohteeseen voi kävellä. Lisähyöty laskee asunnot, jotka kohde lisäisi valitun joukon piiriin.'
    ),
    'data-sources': t('Data and licences', 'Aineistot ja lisenssit'),
    'source-label': t('STUDY DATA', 'TUTKIMUSAINEISTO'),
    'refresh-services': t('Refresh day care from OSM', 'Päivitä päiväkodit OSM:stä'),
    'export-score': t('Export scores ↓', 'Lataa pisteet ↓'),
    's-fit': t('Fit map', 'Koko kartta')
  };
  for (const [id, v] of Object.entries(entries)) $(id).textContent = v;
  for (const id of ['drop-home', 'drop-site']) {
    $(id).addEventListener('click', () => {
      if (compactLayout.matches) {
        mapOptions.open = false;
        $('score-map').querySelector('canvas')?.focus();
      }
    });
  }
  $('open-jobs').textContent = t('Add a workplace', 'Lisää työpaikka');
  $('open-jobs').onclick = () => {
    $('jobs').open = true;
    $('jobs').scrollIntoView({ block: 'start' });
  };
  $('score-load').textContent = cityView
    ? t('Loading the Espoo map…', 'Ladataan Espoon karttaa…')
    : t('Reading the walking network…', 'Luetaan kävelyverkkoa…');
  $('reading-link').onclick = () => {
    if ($('reading-link').hash === '#cell-calculation') $('cell-calculation').open = true;
    if ($('reading-link').hash === '#building-inspector') $('building-inspector').open = true;
  };
  $('method').onclick = () => $('score-method').showModal();
  $('method-close').onclick = () => $('score-method').close();
  $('s-plus').ariaLabel = t('Zoom in', 'Lähennä');
  $('s-minus').ariaLabel = t('Zoom out', 'Loitonna');
  $('method-close').ariaLabel = t('Close', 'Sulje');
  if (cityView && !geekMode) {
    $('subtitle').textContent = t('Everyday walks from any home in Espoo.','Arjen kävelymatkat Espoon kodeista.');
    $('homes-mode').textContent = t('Homes','Kodit');
    $('method-copy').innerHTML = `<h2 id="method-heading">${t('How we estimate walking','Näin kävelymatka arvioidaan')}</h2>
      <p>${t('Each trip follows the walking network from home to the nearest mapped destination. We count the same distance for the return. Minutes depend on your walking speed. Rail and bus trips include only the walk to the stop and back.', 'Matka kulkee kävelyverkkoa pitkin kotoa lähimpään kartoitettuun kohteeseen. Paluumatkalle lasketaan sama pituus. Aika riippuu valitusta kävelynopeudesta. Joukkoliikennematkasta mukaan lasketaan vain kävely pysäkille ja takaisin.')}</p>
      <p>${t('Each registered apartment counts once. The percentages include apartments with a mapped route for every trip in your week. Cutoff colours each map cell by the share within budget. Histogram scale colours it by the average weekly walk per apartment. Zoom in to see individual buildings.', 'Jokainen rekisteröity asunto lasketaan kerran. Prosenttiosuuksissa ovat mukana asunnot, joista on kartoitettu reitti viikkosi jokaiseen kohteeseen. Viikkoraja värittää karttaruudun rajan sisään jäävien asuntojen osuuden mukaan. Jakauman asteikko näyttää asuntojen keskimääräisen viikoittaisen kävelyn. Lähennä karttaa nähdäksesi yksittäiset rakennukset.')}</p>
      <details><summary>${t('Walking paces','Kävelytahdit')}</summary><ul>${walkingPaces.map(pace =>
        `<li>${t(pace.en,pace.fi)} · ${fmt(pace.speed)} km/h</li>`).join('')}</ul></details>
      <a href="./data-sources.html?lang=${lang}">${entries['data-sources']}</a>`;
    return;
  }
  $('method-copy').innerHTML =
    `<h2 id="method-heading">${t('What the scores measure', 'Mitä pisteet mittaavat')}</h2><p>${t('Choose a home to compare walks to everyday destinations. Choose a destination to see how many apartments are within walking distance.', 'Valitse koti, niin näet kävelymatkat eri kohteisiin. Valitse kohde, niin näet, kuinka monesta asunnosta sinne voi kävellä.')}</p><details><summary>${t('Home score · 0 to 100', 'Kodin pisteet · 0–100')}</summary><p>${cityView ? t('The personal score averages the points from your selected activities using their share of total importance. Gradual scoring halves the points at every target distance. Mapped access requires a valid measured walk for each active activity. Missing walks keep their weight in the supported range. The fixed Everyday benchmark uses groceries, pharmacies, libraries, bus and rail at 500 m.','Omat pisteet lasketaan valittujen kohdelajien painotettuna keskiarvona. Liukuvassa pisteytyksessä pisteet puolittuvat jokaisella tavoitematkalla. Kartoitettujen reittien pisteet edellyttävät mitattua kävelymatkaa jokaiseen valittuun kohdelajiin. Puuttuvan reitin paino säilyy pistevälissä. Kiinteä arjen vertailutaso käyttää kauppoja, apteekkeja, kirjastoja, bussia ja raideliikennettä sekä 500 metrin tavoitematkaa.') : t('For each category, use the shortest directed walk to a mapped service. Gradual scoring halves the credit for each target distance walked. With a 500 m target, 500 m earns half credit and 1 km earns a quarter. A home without any measured route has no estimate. Geek mode also offers full credit within a strict limit or a linear decrease to zero at the limit. Take the weighted mean across categories and optional workplaces. An active category with no reachable mapped service earns zero. Zero-weight categories are ignored.', 'Kullekin palvelulajille etsitään lyhin käveltävä reitti verkossa. Liukuvassa pisteytyksessä pisteet puolittuvat jokaista tavoitematkaa kohti. Kun tavoite on 500 m, puolen kilometrin kävelyllä saa puolet pisteistä ja kilometrin kävelyllä neljänneksen. Jos yhtään reittiä ei voida mitata, rakennukselle ei anneta arviota. Nörttitilassa voi valita myös tiukan matkarajan tai lineaarisen pisteytyksen, jossa pisteet laskevat matkarajalla nollaan. Kokonaispisteet ovat palvelujen ja valinnaisten työpaikkojen painotettu keskiarvo. Jos painotetulle palvelulle ei löydy reittiä, sen pisteet ovat nolla. Nollapaino jättää palvelun laskennan ulkopuolelle.')}</p><p>${t('The editable profiles illustrate preferences. Groceries, pharmacies, libraries, school campuses and rail stops use a reviewed Espoo catalogue. A bus-stop point measures proximity. Timetable frequency, opening hours, gradients and step-free access need additional data.', 'Muokattavat profiilit kuvaavat esimerkkimieltymyksiä. Ruokakaupat, apteekit, kirjastot, koulujen toimipisteet ja raideliikenteen pysäkit perustuvat tarkistettuun Espoon kohdeluetteloon. Pysäkkipiste kuvaa läheisyyttä. Vuoroväli, aukioloajat, mäkisyys ja esteettömyys jäävät mittarin ulkopuolelle.')}</p><p>${t('Primary schools teach some or all of grades 1–6, lower secondary schools teach grades 7–9, and general upper secondary schools offer a lukio programme. A campus can serve several stages. The table shows the campus grade range. The nearest walk measures proximity. School assignment and admissions are determined separately.', 'Ala-asteella opetetaan yhtä tai useampaa vuosiluokkaa 1–6 ja yläasteella vuosiluokkia 7–9. Lukio tarkoittaa lukiokoulutusta. Samassa toimipisteessä voi olla useita kouluasteita. Taulukosta näet toimipisteen vuosiluokat. Lähin kävelyreitti kuvaa etäisyyttä. Koulupaikka määräytyy erikseen.')}</p><p>${t('Public libraries come from the Service Map directory. Walks end at the registered main entrance when available. Bus stops and rail, metro or tram destinations have separate weights. HSL identifies boarding points, and mapped metro entrances give a street-level destination where available.', 'Yleiset kirjastot haetaan Palvelukartasta. Reitti päättyy rekisteröidylle pääovelle, jos sen sijainti on tiedossa. Bussipysäkeillä ja raideliikenteellä on erilliset painot. Nousupaikat perustuvat HSL:n aineistoon. Metroreitti päättyy kartoitettuun sisäänkäyntiin, jos se on tiedossa.')}</p></details><details><summary>${t('How destinations were reviewed', 'Miten palvelukohteet tarkistettiin')}</summary><p>${t(
      'On 27 November 2026 we checked sites inside Espoo against city directories, operators’ branch pages and HSL station information. We started with sites that were the closest walk for the most apartments within 500 m. For each decision we recorded the source, date and reason, including missing sites, duplicates and cases with too little evidence.',
      'Tarkistimme 27.11.2026 Espoon rajojen sisällä olevia kohteita kaupungin hakemistoista, toimijoiden omilta sivuilta ja HSL:n asematiedoista. Aloitimme kohteista, jotka olivat mahdollisimman monen asunnon lähin palvelu enintään 500 metrin kävelymatkalla. Kirjasimme lähteen, päivämäärän ja perustelun myös silloin, kun kohde puuttui, oli merkitty kahdesti tai tieto jäi epävarmaksi.'
    )}</p><p>${t(
      'We checked which grades each campus teaches and who can use each service. Small general grocers qualified. Kiosks, specialist food shops, restricted-access schools and hospital supply pharmacies were excluded from the reviewed list. For rail we grouped entrances and platforms by station and mode. Bus stops come directly from HSL.',
      'Selvitimme, mitä luokkia kussakin koulun toimipisteessä opetetaan ja kenelle palvelut on tarkoitettu. Myös pienet päivittäistavarakaupat hyväksyttiin. Kioskit, erikoiselintarvikeliikkeet, rajatulle oppilasryhmälle tarkoitetut koulut ja sairaaloiden sisäiset lääkehuoltopisteet jäivät tarkistetun luettelon ulkopuolelle. Raideliikenteen sisäänkäynnit ja laiturit ryhmiteltiin aseman ja liikennemuodon mukaan. Bussipysäkit tulevat suoraan HSL:ltä.'
    )}</p><p>${t(
      'The November review identified 82 school campus records, 88 general grocers, 21 public pharmacies, 16 public libraries and 29 rail destinations in Espoo. Two pharmacies were found through directories. An approximate point at a confirmed site was sufficient for the citywide comparison. A station can have several distinct street entrances.',
      'Marraskuun tarkistuksessa Espoosta hyväksyttiin 82 koulujen toimipistemerkintää, 88 päivittäistavarakauppaa, 21 yleisölle avointa apteekkia, 16 yleistä kirjastoa ja 29 raideliikenteen kohdetta. Kaksi apteekkia löytyi hakemistojen avulla. Kaupunkitason vertailuun riitti vahvistetun toimipisteen likimääräinen sijainti. Samalle asemalle voi johtaa useita erillisiä sisäänkäyntejä.'
    )}</p></details><details><summary>${t('School stages', 'Kouluasteet')}</summary><p>${t('The Schools setting is shared equally between three stages in a new profile. Expand it to change their shares. A school importance of 3 with equal shares contributes 1 per stage.', 'Uudessa profiilissa koulujen tärkeys jaetaan tasan kolmelle kouluasteelle. Avaa kouluasteiden osuudet, jos haluat muuttaa jakoa. Kun koulujen tärkeys on 3 ja osuudet yhtä suuret, jokaisen kouluasteen tärkeys on 1.')}</p></details><details><summary>${t('How shores and parks are chosen', 'Miten rannat ja puistot valitaan')}</summary><p>${t('Walking to the shore means reaching a place beside the sea or an identified lake. The default includes public beaches, shore paths and mapped pedestrian approaches ending beside the water. “Walk along the shore” selects path stretches and “Visit a public swimming beach or pier” selects reviewed bathing places. For estimated stretches we look for at least 30 m of walking path within 35 m of the shore, following its direction. An approach ending within 10 m can qualify for the general choice. We check the mapped pedestrian network, public-use evidence and intervening barriers. A short route ends at the first eligible walking vertex you can reach. Other shores may be missing, and a mapped arrival does not guarantee an open view, access onto the sand or permission to swim. The review accepted 319 parks, 23 beaches reachable on foot from the mainland and 75 inferred seashore groups. Three previously reviewed waterside paths are also included. Southern Myllyjärvi includes an estimated final 40 m. Four island beaches require a boat. Set an importance above zero to include any of these distances in the score.', 'Kävely rantaan tarkoittaa, että pääset kävellen meren tai tunnistetun järven äärelle. Oletusvalintaan kuuluvat yleiset uimapaikat, rantaa seuraavat polut ja veden äärelle päättyvät kulkureitit. Valitse ”Kävellä rantaa pitkin”, jos haluat nimenomaan rantapolulle. Uintivalinta näyttää tarkistetut uimapaikat. Rantapoluksi arvioimme vähintään 30 metrin pituisen kävelyreitin osan, joka seuraa rantaa enintään 35 metrin etäisyydellä. Enintään 10 metrin päähän rannasta päättyvä reitti voi kelvata veden äärelle pääsyyn. Tarkistamme kartalta kävely-yhteyden, yleistä käyttöä tukevat tiedot sekä reitin ja veden välisiä esteitä. Matka päättyy lähimpään ehdot täyttävään kulkupisteeseen kävelyverkossa. Kartalta voi puuttua kulkupaikkoja. Reitin päässä voi olla kasvillisuutta, penger tai kaide. Tarkistuksessa hyväksyttiin 319 puistoa, 23 mantereelta kävellen saavutettavaa uimarantaa ja 75 kartalta tunnistettua merenrannan reittiryhmää. Mukana on myös kolme aiemmin tarkistettua rantapolkukohdetta. Eteläisen Myllyjärven uimarannan viimeiset 40 m ovat arvio. Neljälle saarten uimarannalle tarvitaan vene. Kun kohteen tärkeys on yli nollan, matka vaikuttaa pisteisiin.')}</p></details><details><summary>${t('How to read the colours', 'Näin luet värejä')}</summary><p>${cityView ? t('Mapped access uses fixed point bands. In Score uncertainty, darker brown means a wider possible score range. Select a home or grid cell to see its lower and upper limits. The Espoo percentile compares unrounded mapped-access scores among registered apartments with every active route, giving each apartment equal weight and splitting ties. The reference count appears alongside the result. A grid tile averages the scored homes, weighted by apartment count. Empty tiles have no scored homes. District ranges include all registered apartments. The park catalogue covers 319 reviewed sites. Other eligible parks may exist.','Kartoitettujen reittien asteikolla pisterajat ovat kiinteät. Pisteiden epävarmuus -näkymässä tummempi ruskea tarkoittaa leveämpää pisteväliä. Valitse koti tai karttaruutu nähdäksesi ala- ja ylärajan. Espoon prosenttipiste vertaa pyöristämättömiä kartoitettujen reittien pisteitä niiden asuntojen joukossa, joilta kaikki valitut reitit löytyivät. Jokainen asunto saa saman painon ja tasapisteet jakavat sijan. Vertailuasuntojen määrä näkyy tuloksen yhteydessä. Karttaruutujen keskiarvot lasketaan pisteytetyistä kodeista asuntomäärillä painotettuina. Ruutu jää värittämättä, jos pisteitä ei ole. Kaupunginosien pisteväleissä ovat mukana kaikki rekisteröidyt asunnot. Aineistossa on 319 tarkistettua puistoa. Muitakin soveltuvia puistoja voi olla.') : t(
      'The legacy study comparison uses the median walking access of scored buildings in Espoo, or the current study. Each building counts once. The scale connects zero, the midpoint and 100 with straight lines. The midpoint earns 50 and uses the median bounded to 25–75, so each access point changes the comparison by at most two points. This is a calibrated access index. The two older scoring rules use percentile ranks with ties at their midpoint and zero retained. Missing buildings are excluded. Zooming keeps the same reference. Select Walking access to compare profiles and areas on a fixed scale.',
      'Aiemman tutkimusnäkymän vertailu perustuu pisteytettyjen rakennusten saavutettavuuden mediaaniin. Jokainen rakennus lasketaan kerran. Asteikko yhdistää nollan, keskikohdan ja sadan suorilla viivoilla. Keskikohta saa 50 pistettä. Se asetetaan mediaaniin, kuitenkin välille 25–75, joten yhden saavutettavuuspisteen ero muuttaa vertailua enintään kaksi pistettä. Tutkimustilan kahdessa vanhemmassa mallissa vertailu kertoo sijoituksen pistejakaumassa. Niissä tasapisteet saavat yhteisen keskisijan ja nolla säilyy nollana. Puuttuvat arviot jätetään vertailusta pois. Vertailualue pysyy samana lähennettäessä. Saavutettavuus-valinta näyttää kiinteän asteikon eri profiilien ja alueiden vertailuun.'
    )}</p></details><details><summary>${t('Destinations', 'Kohteet')}</summary><p>${t('Endpoints use the nearest mapped walking vertex. For an otherwise isolated registered home, a mapped local path or an estimated route along connected driveways can supply the first leg to a public street. The walk includes that distance. Count residential building units within the limit, following streets from homes towards the destination. The combined count includes each apartment once. Rankings describe potential walking reach. Demand, competition and sales need separate data.', 'Reitin päät yhdistetään lähimpään kävelyverkon solmuun. Jos asuinrakennus jää erilliselle verkonosalle, kartoitettu polku tai tonttiteitä pitkin arvioitu kulkuyhteys voi yhdistää sen yleiselle kadulle. Alkuosa lasketaan mukaan kävelymatkaan. Asuinrakennusten huoneistot lasketaan mukaan, jos matka kodista kohteeseen alittaa rajan tai on yhtä pitkä. Kohdejoukon kattavuudessa asunto lasketaan vain kerran. Kysyntä, kilpailu ja myynti vaativat omat aineistonsa.')}</p><p>${t('Building interior points and service centres approximate entrances. Missing mapped services and disconnected streets can lower scores. A neighbourhood study counts only the residential origins inside its boundary.', 'Rakennusten sisäpisteet ja palvelukohteiden keskipisteet arvioivat sisäänkäyntien sijaintia. Puuttuvat kohteet ja katkonainen kävelyverkko voivat laskea pisteitä. Tutkimukseen lasketaan vain alueen sisällä olevat asuinrakennukset.')}</p><p><a href="https://www.espoo.fi/fi/paikkatiedon-avoin-data">Espoo · CC BY 4.0</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a> · <a href="https://hri.fi/data/en/dataset/vaestotietoruudukko">HSY · CC BY 4.0</a> · <a href="https://servicemap.hel.fi">City of Helsinki Service Map · CC BY 4.0</a> · <a href="https://www.hsl.fi/en/hsl/open-data">HSL · CC BY 4.0</a>.</p><p>${t('Locator boundaries and land geometry', 'Paikannuskartan aluerajat ja maa-alueet')}: Espoo, Statistics Finland & HSY (CC BY 4.0). <a href="./vendor/PROJ4-LICENSE.txt">Proj4js · MIT</a> · <a href="./fonts/BARLOW-CONDENSED-LICENSE.txt">Barlow Condensed · OFL</a> · <a href="./fonts/INTER-LICENSE.txt">Inter · OFL</a> · <a href="./fonts/MONO-LICENSE.txt">JetBrains Mono · OFL</a>.</p></details>`;
}
copy();

async function start() {
  let data = await loadGeography();
  if (data.cityNodes) {
    const { loadCityHomes, studyHomeEntries } = await import('./city-data.js');
    data = studyHomeEntries(data, await loadCityHomes());
  }
  const snapId = data.provenance.snapshot,
    crs = data.provenance.crs;
  const translatedStudy = data.provenance.study.replace('Finland', t('Finland', 'Suomi'));
  $('place-title').textContent = translatedStudy.toLocaleUpperCase(lang);
  const model = cohort(prepare(data), true),
    scorer = makeServiceScorer(data);
  const studyBounds = extent(data.cells.flatMap((c) => c.rings[0]));
  const absolute = (p) => p.map((n, i) => n + data.origin[i]);
  const relative = (p) => p.map((n, i) => n - data.origin[i]);
  const saveKey = 'walk-settings-v1/' + snapId;
  let catchmentKey = '',
    catchment = [];
  const catchmentScorer = makeServiceScorer(data);
  const { state, save } = settings(saveKey);
  const showKey = colourKey(state, save, render, false);
  const selection = new Set(state.portfolio);
  let source = getSaved('walk-services-v2/' + snapId, null),
    fetching = false,
    dropped = null,
    locations = [],
    amenityBatch = [],
    residence,
    business,
    selectedHome,
    site,
    drop = '',
    movingSite,
    serviceError = '',
    jobResult = null,
    jobPending = false,
    redraw;
  const siteNodes = data.sites.map((s) => ({
    id: 'site-' + s.id,
    name: t('Candidate ', 'Ehdokas ') + s.id,
    category: 'candidate',
    point: data.nodes[s.node],
    source: 'candidate'
  }));
  const labelSite = destinationName;
  const map = scoreMap($('score-map'), data, {
    onPick(hit) {
      if (drop && !inside(hit.point, studyBounds)) {
        $('map-hint').textContent = t(
          'Place the point inside the study area.',
          'Sijoita piste tutkimusalueen sisälle.'
        );
        return;
      }
      if (drop === 'site' || drop === 'move') {
        const p = hit.point;
        const id = drop === 'move' ? movingSite : 'placed-' + crypto.randomUUID();
        if (drop === 'move') {
          const item = state.custom.find((s) => s.id === id);
          if (!item) {
            drop = '';
            render();
            return;
          }
          item.point = p;
          site = id;
          if ($('site-name').value.trim()) item.name = $('site-name').value.trim();
          drop = '';
          save();
          rebuildLocations();
          return;
        }
        state.custom.push({
          id,
          name:
            $('site-name').value.trim() ||
            t('Proposed site ', 'Ehdotettu kohde ') + (state.custom.length + 1),
          point: p,
          category: 'custom',
          source: 'manual'
        });
        state.filter = 'custom';
        site = id;
        drop = '';
        save();
        rebuildLocations();
        return;
      }
      if (drop === 'home') {
        dropped = hit.point;
        selectedHome = 'point';
        drop = '';
        state.homePoint = dropped;
        save();
        calculateHomes();
        jobs.refreshPoint();
        render();
        return;
      }
      if (state.mode === 'homes' && hit.buildingId && residence.homes.some((b) => b.id === hit.buildingId)) {
        selectedHome = hit.buildingId;
        dropped = null;
        state.homePoint = null;
        save();
        jobs.refreshPoint();
      }
      if (state.mode === 'sites' && hit.locationId) {
        site = hit.locationId;
        if (!filtered().some((l) => l.id === site)) {
          state.filter = 'all';
          save();
        }
      }
      render();
    }
  });
  const schedule = () => {
    if (!redraw)
      redraw = requestAnimationFrame(() => {
        redraw = 0;
        render();
      });
  };
  const overlay = routeOverlay(schedule, (pts) => map.frame(pts));
  const jobs = setupJobs(data, state, {
    save,
    point: () => dropped,
    onResult: (result, pending) => {
      jobResult = result;
      jobPending = pending;
      schedule();
    }
  });
  const syncProfile = profileControls(state, save, render, schedule);
  options(
    $('business-category'),
    [
      ['all', t('All compared locations', 'Kaikki vertailukohteet')],
      ['candidate', t('Model candidate sites', 'Mallin ehdokaspaikat')],
      ...Object.entries(labels)
    ],
    state.filter
  );
  $('score-limit').value = state.limit;
  $('score-limit').onchange = () => {
    state.limit = +$('score-limit').value;
    save();
    calculate();
    render();
  };
  $('drop-home').onclick = () => {
    drop = drop === 'home' ? '' : 'home';
    render();
  };
  $('drop-site').onclick = () => {
    drop = drop === 'site' ? '' : 'site';
    render();
  };
  $('homes-mode').onclick = () => {
    state.mode = 'homes';
    drop = '';
    save();
    render();
  };
  $('sites-mode').onclick = () => {
    state.mode = 'sites';
    drop = '';
    save();
    render();
  };
  $('s-minus').onclick = () => map.zoom(0.68);
  $('s-plus').onclick = () => map.zoom(1.5);
  $('s-fit').onclick = () => map.fit();
  $('business-category').onchange = () => {
    state.filter = $('business-category').value;
    site = null;
    save();
    render();
  };
  $('site-list').onchange = () => {
    site = $('site-list').value;
    render();
  };
  $('home-list').onchange = () => {
    selectedHome = $('home-list').value;
    if (selectedHome !== 'point') {
      const home = model.buildings.find((b) => b.id === selectedHome);
      if (home) map.focus(home.point);
      dropped = null;
      state.homePoint = null;
      save();
      jobs.refreshPoint();
    }
    render();
  };
  $('toggle-site').onclick = () => {
    if (!site) return;
    if (selection.has(site)) selection.delete(site);
    else selection.add(site);
    state.portfolio = [...selection];
    save();
    calculateBusiness();
    render();
  };
  function calculateHomes() {
    residence = scorer.score(
      model,
      amenityBatch,
      amenityBatch.map((s) => s.id),
      cats,
      state.limit,
      dropped
    );
  }
  function calculateBusiness() {
    business = scorer.score(model, locations, selection, [], state.limit);
  }
  function calculate() {
    calculateHomes();
    calculateBusiness();
  }
  function rebuildLocations() {
    const known = (source?.services || []).map((s) => ({
      ...s,
      category: ['supermarket', 'convenience'].includes(s.category) ? 'grocery' : s.category,
      point: relative(project([s.lon, s.lat], crs)),
      source: s.source || 'osm'
    }));
    amenityBatch = state.includeCustom ? known.concat(state.custom) : known;
    locations = [...groupStations(known, selection), ...siteNodes, ...state.custom];
    const available = new Set(locations.map((l) => l.id));
    for (const id of selection) if (!available.has(id)) selection.delete(id);
    if (selection.size !== state.portfolio.length || state.portfolio.some((id) => !selection.has(id))) {
      state.portfolio = [...selection];
      save();
    }
    calculate();
    if (!selectedHome)
      selectedHome = residence.homes.reduce(
        (best, b) => (!best || b.units > best.units ? b : best),
        null
      )?.id;
    render();
  }
  function filtered() {
    return business.locations
      .filter((l) => state.filter === 'all' || serviceGroups(l).includes(state.filter))
      .sort((a, b) => b.buildingUnits - a.buildingUnits || a.id.localeCompare(b.id));
  }
  function score(home, distances) {
    if (!home || (!source && Object.entries(state.weights).some(([key, w]) => key !== 'custom' && w > 0)))
      return null;
    const hasRoute = home.nearest.some(n => measuredWalk(n.distanceMm)) ||
      state.jobs.some(job => job.weight > 0 && measuredWalk(distances?.[job.id]));
    if (state.rule === 'smooth' && !hasRoute) return null;
    let sum = Object.values(state.weights).reduce((n, w) => n + w, 0);
    let credit = sum * (homeScore(home, state.weights, state.limit, state.rule) || 0);
    for (const job of state.jobs) {
      if (!job.weight) continue;
      if (jobPending || !jobResult || jobResult.jobs.find((j) => j.id === job.id)?.status !== 'snapped')
        return null;
      const d = distances?.[job.id];
      const frac = walkCredit(d, state.workLimit * 1000, state.rule);
      sum += job.weight;
      credit += 100 * job.weight * frac;
    }
    return sum > 0 ? credit / sum : null;
  }
  function areaSummary(homes) {
    let units = 0,
      weighted = 0;
    for (const home of homes) {
      if (Number.isFinite(home.score) && home.units > 0) {
        units += home.units;
        weighted += home.score * home.units;
      }
    }
    return { mean: units ? weighted / units : null, scoredUnits: units, totalUnits: model.total };
  }
  const homeName = (h) => h.id + ' · ' + fmt(h.units) + ' ' + t('units', 'huoneistoa');
  function render() {
    if (!residence || !business) return;
    const isHome = state.mode === 'homes';
    $('homes-mode').setAttribute('aria-pressed', isHome);
    $('sites-mode').setAttribute('aria-pressed', !isHome);
    $('home-control').hidden = $('home-reading').hidden = !isHome;
    $('site-control').hidden = $('site-reading').hidden = isHome;
    $('map-title').textContent = isHome
      ? t('Everyday life on foot', 'Arki jalan')
      : t('Apartments within reach', 'Asunnot kävelyetäisyydellä');
    syncProfile();
    $('business-category').value = state.filter;
    const h = residence.homes.find((h) => h.id === selectedHome) || residence.homes[0];
    const test = selectedHome === 'point' && dropped && residence.testHome,
      home = test || h;
    const homes = residence.homes.map((h) => ({
      id: h.id,
      point: h.point,
      units: h.units,
      score: score(h, jobResult?.homes.get(h.id))
    }));
    const focusScore = test ? score(test, jobResult?.testHome) : homes.find((b) => b.id === h?.id)?.score;
    const ranked = filtered();
    if (!ranked.some((l) => l.id === site)) site = ranked[0]?.id;
    const location = business.locations.find((l) => l.id === site);
    const scale = isHome
      ? residentialScale(homes.map(h => h.score), state.colourMode, state.rule)
      : makeColourScale(ranked.map(site => site.buildingUnits), 'relative', 'count');
    const rating = isHome ? scoreReading(scale, focusScore, false) : null;
    readingLink(isHome && home ? 'home-reading' : !isHome && ranked.length ? 'site-reading' : null);
    const area = areaSummary(homes);
    $('area-mean').hidden = !isHome;
    $('area-mean').textContent = rating?.secondary || '';
    $('area-denominator').hidden = !isHome;
    $('area-denominator').textContent =
      t('Average walking access', 'Saavutettavuuden keskiarvo') + ' · ' + displayScore(area.mean) +
      t(' / 100, weighted across ', ' / 100, painotettu asuntomäärillä. Mukana ') +
      fmt(area.scoredUnits) +
      ' / ' +
      fmt(area.totalUnits) +
      ' ' +
      t('apartments.', 'asuntoa.');
    if (isHome) showRating(rating);
    else $('summary-score').textContent = t('Selected site', 'Valittu kohde') +
        ' · ' +
        fmt(location?.buildingUnits || 0) +
        ' ' +
        t('units', 'huoneistoa');
    $('export-score').disabled = jobPending;
    showKey(scale, !isHome);
    $('map-hint').textContent = drop
      ? t('Click the map to set the new point.', 'Aseta uusi piste napsauttamalla karttaa.')
      : t(
          'Click to inspect. Drag to pan, scroll to zoom.',
          'Tarkastele napsauttamalla. Siirrä vetämällä ja lähennä vierittämällä.'
        );
    $('drop-home').setAttribute('aria-pressed', drop === 'home');
    $('drop-site').setAttribute('aria-pressed', drop === 'site');
    if (state.mode === 'sites' && location) {
      const key = JSON.stringify([location.id, location.point, state.limit]);
      if (key !== catchmentKey) {
        catchmentKey = key;
        catchment = catchmentScorer
          .score(model, [location], [location.id], [serviceGroups(location)[0]], state.limit)
          .homes.filter((h) => h.nearest[0].within)
          .map((h) => ({ id: h.id, point: h.point, score: 90 }));
      }
    }
    const targets =
      isHome && home
        ? home.nearest.flatMap((n) => {
            const dest = amenityBatch.find((d) => d.id === n.id);
            return dest && Number.isFinite(n.distanceMm)
              ? [{ id: n.category, point: dest.point, title: labels[n.category] }]
              : [];
          })
        : [];
    const jobTargets = state.jobs.map((j) => ({ id: j.id, point: project([j.lon, j.lat]), title: j.name }));
    const traceOrigin = test ? { point: dropped } : model.buildings.find((b) => b.id === h?.id);
    const key = isHome && traceOrigin ? JSON.stringify([traceOrigin.point, targets, jobTargets]) : null;
    overlay.set(key, async () => {
      const services = scorer
        .trace(traceOrigin, targets)
        .map((r) => ({ ...r, ...routeStyle(r.id, r.title, r.distanceMm) }));
      if (!jobTargets.length) return services;
      const xy = project(unproject(absolute(traceOrigin.point), crs));
      const walks = await cityRoutes(xy, jobTargets, traceOrigin.networkEntry);
      return [
        ...services,
        ...walks.map((r, i) => ({
          ...r,
          points: r.points.map((p) => relative(project(unproject(p), crs))),
          ...routeStyle(r.id, jobTargets[i].title, r.distanceMm)
        }))
      ];
    });
    map.update({
      colourScale: scale,
      routes: isHome ? overlay.visible() : [],
      mode: state.mode,
      homes: isHome ? homes : location ? catchment : [],
      locations: (isHome ? [] : ranked).flatMap((l) => (l.accessPoints ?? [l.point]).map((point) => ({
        ...l, point, coverage: l.buildingUnits, focused: l.id === site
      }))),
      inspectedPoint: isHome ? (test ? dropped : h?.point) : location?.point,
      dropMode: !!drop
    });
    if (isHome) {
      options(
        $('home-list'),
        [
          ...(dropped ? [['point', t('Your test point', 'Oma testipiste')]] : []),
          ...residence.homes.map((h) => [h.id, homeName(h)])
        ],
        test ? 'point' : h?.id
      );
      $('home-score').textContent = rating.primary;
      $('home-description').textContent = home
        ? (test ? t('Your proposed home.', 'Ehdotettu kotipiste.') : homeName(h)) +
          ' · ' +
          t('Nearest mapped destination in each category.', 'Kunkin palvelulajin lähin kartoitettu kohde.')
        : t(
            'No residential buildings with positive weights.',
            'Alueella ei ole asuinrakennuksia, joilla on positiivinen huoneistomäärä.'
          );
      if (!test && h) {
        const b = model.buildings.find((b) => b.id === h.id),
          area = b.footprintM2 ?? footprintArea(b.rings);
        const basis = b.weightSource?.startsWith('estimated')
          ? t('estimated units', 'arvioitua huoneistoa')
          : t('recorded units', 'kirjattua huoneistoa');
        $('home-description').textContent =
          b.id +
          ' · ' +
          fmt(b.units) +
          ' ' +
          basis +
          (area === null
            ? ' · ' + t('point record; footprint unavailable', 'pistekohde, ei pohjapinta-alaa')
            : ' · ' + fmt(Math.round(area)) + ' m² ' + t('footprint', 'pohjapinta-ala')) +
          (b.floorArea > 0
            ? ' · ' + fmt(Math.round(b.floorArea)) + ' m² ' + t('floor area', 'kerrosala')
            : '') +
          (b.storeys != null ? ' · ' + fmt(b.storeys) + ' ' + t('storeys', 'kerrosta') : '') +
          (b.useCode ? ' · ' + t('register use ', 'käyttötarkoitus ') + b.useCode : '') +
          (Number.isFinite(b.connectorMm) ? ' · ' + t('walking connector ', 'liityntä kävelyverkkoon ') + reading(b.connectorMm) : '');
        if (b.networkEntry?.kind === 'inferred')
          $('home-description').textContent += ' · ' + t('Estimated first leg on mapped local access ways', 'Reitin alkuosa on arvioitu kartoitettuja tonttireittejä pitkin');
      }
      const workDistances = test ? jobResult?.testHome : jobResult?.homes.get(h?.id);
      const calculation = (home?.nearest || []).map(n => ({
        title: labels[n.category], distance: n.distanceMm, weight: state.weights[n.category] ?? 0
      }));
      if (home) for (const job of state.jobs) calculation.push({
        title: job.name, distance: workDistances?.[job.id], weight: job.weight, workplace: true, pending: jobPending
      });
      showCalculation(calculation, state, focusScore, scale);
      tableHeader('home-head', [
        t('Category', 'Palvelu'),
        t('Nearest destination', 'Lähin kohde'),
        t('Walk', 'Kävelymatka'),
        t('Importance', 'Tärkeys')
      ]);
      const serviceById = new Map(amenityBatch.map((s) => [s.id, s]));
      $('home-dist').replaceChildren();
      for (const item of home?.nearest || [])
        rowInto($('home-dist'), [
          routeCategory(item.category, labels[item.category]),
          destinationCell(serviceById.get(item.id), item.category),
          reading(item.distanceMm),
          fmt(state.weights[item.category] ?? 0)
        ]);
      for (const job of state.jobs) {
        const distances = test ? jobResult?.testHome : jobResult?.homes.get(h?.id);
        rowInto($('home-dist'), [
          routeCategory(job.id, t('Workplace', 'Työpaikka')),
          job.name,
          jobPending ? t('Calculating…', 'Lasketaan…') : reading(distances?.[job.id]),
          String(job.weight)
        ]);
      }
    } else {
      options(
        $('site-list'),
        ranked.map((l) => [l.id, labelSite(l) + ' · ' + fmt(l.buildingUnits)]),
        site
      );
      $('site-detail').textContent = location
        ? fmt(location.buildingUnits) +
          ' ' +
          t('units in reach', 'huoneistoa kävelyetäisyydellä') +
          ' · ' +
          fmt(location.selected ? location.buildingUniqueUnits : location.buildingMarginalUnits) +
          ' ' +
          (location.selected
            ? t('unique to this site', 'vain tämän kohteen piirissä')
            : t('additional units', 'lisähuoneistoa'))
        : t('No locations in this category.', 'Tämän luokan kohteita ei ole.');
      $('toggle-site').textContent = selection.has(site)
        ? t('Remove from set', 'Poista joukosta')
        : t('Add to comparison set', 'Lisää vertailujoukkoon');
      $('toggle-site').disabled = !site;
      $('portfolio').replaceChildren(
        document.createTextNode(
          t('Selected set', 'Valittu joukko') +
            ' · ' +
            selection.size +
            ' ' +
            t('locations', 'kohdetta') +
            ' · ' +
            fmt(business.union.buildingUnits) +
            ' / ' +
            fmt(model.total) +
            ' ' +
            t('units covered', 'huoneistoa saavutettavissa')
        )
      );
      if (state.custom.length) {
        const label = document.createElement('label'),
          input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = state.includeCustom;
        input.onchange = () => {
          state.includeCustom = input.checked;
          save();
          rebuildLocations();
        };
        label.append(
          input,
          ' ' +
            t(
              'Include placed sites as “Your places” in residential scores',
              'Käytä lisättyjä pisteitä asumisen pisteissä omina kohteina'
            )
        );
        $('portfolio').append(document.createElement('br'), label);
      }
      if (location?.id.startsWith('placed-')) {
        const move = document.createElement('button');
        move.className = 'textlink';
        move.textContent = t('Move or rename this point', 'Siirrä tai nimeä piste');
        move.onclick = () => {
          drop = 'move';
          movingSite = location.id;
          $('site-name').value = location.name;
          render();
        };
        $('portfolio').append(document.createElement('br'), move);
        const btn = document.createElement('button');
        btn.className = 'textlink';
        btn.textContent = t('Delete this point', 'Poista tämä piste');
        btn.onclick = () => {
          state.custom = state.custom.filter((p) => p.id !== site);
          selection.delete(site);
          state.portfolio = [...selection];
          site = null;
          save();
          rebuildLocations();
        };
        $('portfolio').append(document.createElement('br'), btn);
      }
      $('rank-meta').textContent = fmt(ranked.length) + ' ' + t('LOCATIONS', 'KOHDETTA');
      tableHeader('rank-head', [
        t('Location', 'Kohde'),
        t('Type', 'Tyyppi'),
        t('Units', 'Huoneistot'),
        t('Extra units', 'Lisähuoneistot')
      ]);
      $('rank-rows').replaceChildren();
      for (const l of ranked) {
        const button = document.createElement('button');
        button.textContent = labelSite(l);
        button.onclick = () => {
          site = l.id;
          render();
          map.focus(l.point);
        };
        rowInto($('rank-rows'), [
          button,
          serviceGroups(l).map((group) => labels[group] || t('Candidate', 'Ehdokas')).join(' / '),
          fmt(l.buildingUnits),
          fmt(l.buildingMarginalUnits)
        ]);
      }
    }
    $('service-state').textContent =
      serviceError ||
      (fetching
        ? t('Fetching mapped services…', 'Haetaan kartoitettuja palveluja…')
        : source
          ? t('Mapped destinations', 'Kartoitettuja kohteita') +
            ' · ' +
            fmt(source.services.length) +
            ' · ' + t('Destination review', 'Kohteiden tarkistus') + ' ' +
            source.publicSources.destinationReview.reviewed + ' · ' + t('OSM day care', 'OSM-päiväkodit') + ' ' +
            (source.timestamp || source.retrieved || '').slice(0, 10)
          : t(
              'Fetch mapped services to score local amenities.',
              'Hae karttapalvelut asumisen pisteytystä varten.'
            ));
  }
  async function regionalServices() {
    const r = await fetch('./atlas/espoo-services.json');
    if (!r.ok) throw Error(t('Could not open the service snapshot.', 'Palvelujen otosta ei voitu avata.'));
    return r.json();
  }
  async function fetchServices() {
    if (fetching) return;
    fetching = true;
    serviceError = '';
    $('refresh-services').disabled = true;
    render();
    try {
      const box = studyBounds.map((n, i) => n + data.origin[i % 2] + (i < 2 ? -1000 : 1000));
      const bbox = geographicBox(box, crs);
      const r = await readSource('services', bbox, parseServices, {
        progress: (v) => {
          $('service-state').textContent = t('Fetching services', 'Haetaan palveluja') + ' · ' + v;
        }
      });
      const regional = await regionalServices();
      source = {
        ...r.value,
        publicSources: regional.publicSources,
        bbox,
        url: r.url,
        retrieved: r.retrieved,
        services: studyServices(r.value.services, regional, box, crs)
      };
      putSaved('walk-services-v2/' + snapId, source);
      rebuildLocations();
    } catch (e) {
      serviceError =
        t('Service update failed. You can retry. ', 'Palvelupäivitys epäonnistui. Voit yrittää uudelleen. ') +
        e.message;
    } finally {
      fetching = false;
      $('refresh-services').disabled = false;
      render();
    }
  }
  $('refresh-services').onclick = fetchServices;
  $('export-score').onclick = () => {
    const scored = residence.homes.map((h) => ({
      ...h,
      workplaces: jobResult?.homes.get(h.id) || {},
      score: score(h, jobResult?.homes.get(h.id))
    }));
    const rank = residentialScale(scored.map((h) => h.score), 'fixed', state.rule).comparison;
    const pinScore = dropped ? score(residence.testHome, jobResult?.testHome) : null;
    const sourceById = new Map(locations.map((l) => [l.id, l]));
    const byHome = new Map(model.buildings.map((b) => [b.id, b]));
    download({
      areaScore: areaSummary(scored),
      schema: 'espoo-walkability/v1',
      provenance: data.provenance,
      serviceSource: {
        url: source?.url,
        timestamp: source?.timestamp,
        retrieved: source?.retrieved,
        bbox: source?.bbox,
        graphVersion: source?.graphVersion,
        publicSources: source?.publicSources,
        attribution: '© OpenStreetMap contributors',
        licence: 'ODbL 1.0'
      },
      workplaceNetwork: jobResult?.version,
      workplaceSnaps: jobResult?.jobs,
      thresholdMetres: state.limit,
      rule: state.rule,
      profile: state.profile,
      weights: state.weights,
      workplaces: state.jobs,
      workLimitMetres: state.workLimit,
      crs,
      origin: data.origin,
      includeProposedInHomeScores: state.includeCustom,
      portfolio: [...selection],
      combined: business.union,
      locations: business.locations.map((l) => ({
        ...l,
        ...sourceById.get(l.id),
        lonLat: unproject(absolute(l.point), crs)
      })),
      homes: scored.map((h) => {
        const b = byHome.get(h.id);
        return {
          ...h,
          comparisonScore: rank(h.score),
          ...(b.networkEntry && { networkEntry: b.networkEntry }),
          weightSource: b.weightSource || 'recorded',
          footprintM2: b.footprintM2 ?? footprintArea(b.rings),
          floorArea: b.floorArea ?? null
        };
      }),
      testHome: dropped
        ? {
            ...residence.testHome,
            point: dropped,
            workplaces: jobResult?.testHome,
            score: pinScore,
            comparisonScore: rank(pinScore)
          }
        : null
    });
  };
  if (source) {
    // Existing studies keep their day-care refresh and adopt the current reviewed destinations.
    const regional = await regionalServices();
    const box = studyBounds.map((n, i) => n + data.origin[i % 2] + (i < 2 ? -1000 : 1000));
    source = { ...source, publicSources: regional.publicSources, services: studyServices(source.services, regional, box, crs) };
  }
  if (!source && areaId()) {
    const regional = await regionalServices();
    const box = studyBounds.map((n, i) => n + data.origin[i % 2] + (i < 2 ? -1000 : 1000));
    source = {
      ...regional,
      bbox: geographicBox(box, crs),
      services: regional.services.filter((s) => {
        const [x, y] = project([s.lon, s.lat], crs);
        return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
      })
    };
  }
  if (!source && !areaId()) {
    source =
      globalThis.ATLAS_REFERENCE_SERVICES ||
      (await fetch('./atlas/reference-services.json').then((r) => r.json()));
  }
  const counts = data.provenance.area?.counts;
  $('source-info').textContent =
    fmt(model.total) +
    ' ' +
    t('units in residential buildings.', 'huoneistoa asuinrakennuksissa.') +
    ' ' +
    (counts
      ? t('Across all building uses: ', 'Kaikki rakennusten käyttötarkoitukset: ') +
        fmt(counts.recordedUnits) +
        ' ' +
        t('recorded', 'kirjattua') +
        ', ' +
        fmt(counts.estimatedUnits) +
        ' ' +
        t('estimated', 'arvioitua') +
        ', ' +
        fmt(counts.missingBuildings) +
        ' ' +
        t('buildings without a usable count.', 'rakennusta ilman käyttökelpoista määrää.')
      : t(
          'Recorded counts from the frozen Espoo register.',
          'Kirjatut määrät Espoon rekisterin tallennetusta otoksesta.'
        ));
  if (data.provenance.sources?.some((s) => s.coverage === 'partial'))
    $('source-info').textContent +=
      ' ' +
      t(
        'Part of the street buffer falls outside the bundled graph.',
        'Osa katuverkon reunavyöhykkeestä jää tallennetun verkon ulkopuolelle.'
      );
  if (data.provenance.area?.counts.estimatedBuildings > 0) {
    const a = data.provenance.area;
    $('source-info').textContent +=
      ' ' +
      t('Estimation factor', 'Arvion kerrosala') +
      ' ' +
      fmt(Math.round(a.effectiveFactor * 10) / 10) +
      ' m²/' +
      t('unit', 'huoneisto') +
      ' (' +
      (a.calibrate && a.donorBuildings >= 5
        ? t('local median', 'paikallinen mediaani')
        : t('manual setting', 'oma asetus')) +
      ').';
  }
  dropped = state.homePoint || null;
  if (dropped) selectedHome = 'point';
  $('workspace').hidden = false;
  $('score-load').hidden = true;
  rebuildLocations();
  jobs.start();
  document.body.dataset.ready = 'true';
  if (!source) fetchServices();
}
(cityView ? import('./city-app.js').then((m) => m.startCity(picker)) : start()).catch((e) => {
  $('score-load').hidden = false;
  $('score-load').textContent = t('Could not open this study. ', 'Tutkimusta ei voitu avata. ') + e.message;
  console.error(e);
});
