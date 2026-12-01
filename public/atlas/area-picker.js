import { loadCityWater } from './city-water.js';
import { lang, t } from './i18n.js';
import { readSource } from './source-requests.js';
import { readBuildings } from './building-query.js';
import { parseWalks } from './walk-source.js';
import { BUFFER, makeArea } from './make-area.js';
import { studyBox, geographicBox, project, unproject } from './spatial.js';
import { readArea, storeArea } from './storage.js';
import * as cityWalks from './workplaces.js';

export const areaId = () => new URL(location.href).searchParams.get('area');
export async function loadGeography() {
  const id = areaId();
  if (id) {
    const data = await readArea(id);
    if (!data)
      throw Error(
        t(
          'This area is saved in the browser where it was created. Build an area here or open the reference study.',
          'Alue on tallennettu selaimeen, jossa se luotiin. Luo alue tässä selaimessa tai avaa esimerkkitutkimus.'
        )
      );
    return data;
  }
  return (
    globalThis.ATLAS_GEOGRAPHY ||
    (await fetch('./atlas/geography.json').then((r) => {
      if (!r.ok)
        throw Error(t('Could not open the reference geography.', 'Esimerkkialueen avaaminen epäonnistui.'));
      return r.json();
    }))
  );
}
export function appURL(file) {
  const u = new URL(file, location.href);
  for (const key of ['area', 'lang', 'geek']) {
    const v = new URL(location.href).searchParams.get(key);
    if (v) u.searchParams.set(key, v);
  }
  return u;
}
function openId(id, scoring = false) {
  const url = new URL(location.href);
  url.hash = '';
  url.searchParams.delete('building');
  url.searchParams.delete('district');
  if (scoring) {
    url.searchParams.delete('view');
    if (!id) url.searchParams.set('view', 'reference');
  }
  if (id) url.searchParams.set('area', id);
  else url.searchParams.delete('area');
  location.assign(url);
}
export function installAreaPicker(trigger, { scoring = false } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'area-dialog';
  dialog.id = 'area-dialog';
  dialog.innerHTML = `<form id="area-form"><div class="dialog-head"><span class="kicker">ESPOO / ESBO</span><button type="button" id="area-close" aria-label="${t('Close', 'Sulje')}">✕</button></div>
  <h2>${t('Choose a neighbourhood', 'Valitse tutkimusalue')}</h2><p>${t('Choose a district, then click the map to position your study square.', 'Valitse kaupunginosa ja sijoita tutkimusruutu napsauttamalla karttaa.')}</p>
  <div class="area-fields"><label>${t('Go to district', 'Siirry kaupunginosaan')}<select id="area-district"></select></label><label>${t('Square width', 'Ruudun leveys')}<select id="area-size"><option>500</option><option>750</option><option selected>1000</option><option>1500</option></select> m</label></div>
  <div class="locator"><canvas id="area-map" aria-label="${t('District locator. The coordinates below can also position the square.', 'Kaupunginosakartta. Voit sijoittaa ruudun myös alla olevilla koordinaateilla.')}"></canvas><div class="locator-zoom"><button type="button" id="area-minus" aria-label="${t('Zoom out', 'Loitonna')}">−</button><button type="button" id="area-plus" aria-label="${t('Zoom in', 'Lähennä')}">+</button></div></div>
  <div class="map-credits">Espoo · HSY · <span id="locator-water-credit"></span> <a href="./data-sources.html?lang=${lang}">${t('Data and licences', 'Aineistot ja lisenssit')}</a></div>
  <div class="area-fields"><label>${t('Latitude', 'Leveysaste')}<input id="area-lat" type="number" step="any" min="59.75" max="60.50" required></label><label>${t('Longitude', 'Pituusaste')}<input id="area-lon" type="number" step="any" min="24.15" max="25.10" required></label></div>
  <label class="network-choice">${t('Walking network', 'Kävelyverkko')} <select id="area-network"><option value="snapshot">${t('Espoo snapshot · fast', 'Tallennettu Espoon verkko · nopea')}</option><option value="live">${t('Fetch current OpenStreetMap', 'Hae ajantasainen OpenStreetMap')}</option></select></label>
  <fieldset><legend>${t('Apartment weights', 'Asuntomäärät')}</legend><p>${t('Use recorded unit counts, including recorded zeros.', 'Käytä rekisterin huoneistomääriä, myös kirjattuja nollia.')}</p><label><input type="checkbox" id="area-estimate"> ${t('Estimate missing counts in residential buildings', 'Arvioi asuinrakennusten puuttuvat huoneistomäärät')}</label>
  <label id="area-calibrate-label" hidden><input type="checkbox" id="area-calibrate" checked> ${t('Use the local median floor area per unit when at least five residential buildings have both fields.', 'Käytä paikallista mediaanikerrosalaa asuntoa kohti, kun molemmat tiedot löytyvät vähintään viidestä asuinrakennuksesta.')}</label>
  <label id="area-factor-label" hidden>${t('Manual or fallback m² per unit', 'Oma tai varalla käytettävä m²/huoneisto')} <input id="area-factor" type="number" min="20" max="250" value="80" step="1"> m²</label></fieldset>
  <p class="explain">${t('Espoo supplies buildings. OpenStreetMap supplies walking routes in a 1 km buffer. Your browser builds the grid, snaps the origins and saves the area locally.', 'Rakennukset haetaan Espoon kaupungilta ja kävelyverkko OpenStreetMapista kilometrin reunavyöhykkeineen. Selain rakentaa ruudukon, liittää lähtöpisteet verkkoon ja tallentaa alueen paikallisesti.')}</p>
  <div class="area-actions"><button type="submit" class="solid" id="build-area">${t('Fetch & build study', 'Hae aineistot ja luo tutkimus')}</button><button type="button" id="area-reference">${t('Open reference area', 'Avaa esimerkkialue')}</button></div>
  <p id="area-status" role="status"></p></form>`;
  document.body.append(dialog);
  const el = (id) => dialog.querySelector('#' + id);
  let locator,
    point = project([24.74115, 60.15728]),
    camera = [...point],
    span = 7500,
    active,
    job;
  let pathCache = [], water;
  function ringPath(rings) {
    const p = new Path2D();
    for (const r of rings) {
      r.forEach(([x, y], i) => (i ? p.lineTo(x, -y) : p.moveTo(x, -y)));
      p.closePath();
    }
    return p;
  }
  function draw() {
    if (!dialog.open || !locator) return;
    const canvas = el('area-map'),
      g = canvas.getContext('2d'),
      w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = Math.min(devicePixelRatio, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    g.scale(dpr, dpr);
    g.fillStyle = water ? '#ecece2' : '#c5dcd8';
    g.fillRect(0, 0, w, h);
    const scale = Math.min(w, h) / span;
    g.save();
    g.translate(w / 2, h / 2);
    g.scale(scale, scale);
    g.translate(-camera[0], camera[1]);
    for (const [d, land, boundary] of pathCache) {
      const p = water ? boundary : land;
      g.fillStyle = d.id === active ? '#dedfc4' : '#f1efe2';
      g.fill(p, 'evenodd');
      g.lineWidth = 0.8 / scale;
      g.strokeStyle = '#9aa99b';
      g.stroke(p);
    }
    if (water) {
      g.save();
      g.scale(1,-1);
      water.draw(g,[camera[0]-w/(2*scale),camera[1]-h/(2*scale),camera[0]+w/(2*scale),camera[1]+h/(2*scale)]);
      g.restore();
    }
    const b = studyBox(point, Number(el('area-size').value));
    g.fillStyle = 'rgba(190,82,43,.23)';
    g.strokeStyle = '#954321';
    g.lineWidth = 2 / scale;
    g.fillRect(b[0], -b[3], b[2] - b[0], b[3] - b[1]);
    g.strokeRect(b[0], -b[3], b[2] - b[0], b[3] - b[1]);
    g.restore();
    g.font = '11px system-ui';
    g.fillStyle = '#334d44';
    g.textAlign = 'center';
    for (const d of locator.districts) {
      const x = w / 2 + (d.centre[0] - camera[0]) * scale,
        y = h / 2 - (d.centre[1] - camera[1]) * scale;
      if (x > 30 && x < w - 30 && y > 12 && y < h - 5 && (span < 15000 || d.id === active))
        g.fillText(d.name, x, y - 5);
    }
  }
  function identify(p) {
    const g = el('area-map').getContext('2d');
    g.save();
    g.resetTransform();
    const found = pathCache.find(([, , a]) => g.isPointInPath(a, p[0], -p[1], 'evenodd'));
    g.restore();
    return found?.[0];
  }
  function sync(centre = false) {
    const [lon, lat] = unproject(point);
    el('area-lat').value = lat.toFixed(6);
    el('area-lon').value = lon.toFixed(6);
    const d = identify(point);
    active = d?.id;
    el('area-district').value = active || '';
    if (centre) camera = [...point];
    draw();
  }
  async function setup() {
    dialog.showModal();
    try {
      if (!locator) {
        locator = globalThis.ATLAS_DISTRICTS || (await fetch('./atlas/districts.json').then((r) => r.json()));
        water = await loadCityWater().catch(() => null);
        el('locator-water-credit').textContent = water ? 'Syke · MML ·' : t('Generalised shoreline ·','Yleistetty rantaviiva ·');
        pathCache = locator.districts.map((d) => [d, ringPath(d.landRings), ringPath(d.rings)]);
        el('area-district').replaceChildren(
          new Option('—', ''),
          ...locator.districts.map((d) => new Option(d.name, d.id))
        );
      }
      sync();
    } catch {
      el('area-status').textContent = t(
        'The district map could not be opened.',
        'Kaupunginosakarttaa ei voitu avata.'
      );
    }
  }
  el('area-map').onclick = (e) => {
    if (job || !locator) return;
    const c = el('area-map'),
      b = c.getBoundingClientRect(),
      scale = Math.min(b.width, b.height) / span;
    point = [
      camera[0] + (e.clientX - b.left - b.width / 2) / scale,
      camera[1] - (e.clientY - b.top - b.height / 2) / scale
    ];
    sync();
  };
  for (const [id, factor] of [
    ['area-minus', 1.9],
    ['area-plus', 1 / 1.9]
  ])
    el(id).onclick = () => {
      span = Math.max(1200, Math.min(44000, span * factor));
      camera = [...point];
      draw();
    };
  el('area-district').onchange = () => {
    const d = locator?.districts.find((d) => d.id === el('area-district').value);
    if (d) {
      point = [...d.centre];
      sync(true);
    }
  };
  for (const id of ['area-lat', 'area-lon'])
    el(id).onchange = () => {
      const lat = el('area-lat').valueAsNumber,
        lon = el('area-lon').valueAsNumber;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        point = project([lon, lat]);
        sync(true);
      }
    };
  el('area-size').onchange = draw;
  el('area-estimate').onchange = () => {
    el('area-factor-label').hidden = el('area-calibrate-label').hidden = !el('area-estimate').checked;
  };
  if (globalThis.ATLAS_GEOGRAPHY || location.protocol === 'file:') {
    el('area-network').value = 'live';
    el('area-network').options[0].disabled = true;
  }
  el('area-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => job?.abort());
  el('area-reference').onclick = () => openId(null, scoring);
  trigger.onclick = setup;
  new ResizeObserver(draw).observe(el('area-map'));
  el('area-form').onsubmit = async (e) => {
    e.preventDefault();
    if (job || !locator) return;
    point = project([el('area-lon').valueAsNumber, el('area-lat').valueAsNumber]);
    const district = identify(point);
    if (!district) {
      el('area-status').textContent = t(
        'Place the centre inside an Espoo district.',
        'Sijoita keskipiste Espoon kaupunginosan sisälle.'
      );
      return;
    }
    const bounds = studyBox(point, Number(el('area-size').value));
    const areaPerUnit = el('area-factor').valueAsNumber,
      estimateMissing = el('area-estimate').checked;
    const useSnapshot = el('area-network').value === 'snapshot';
    job = new AbortController();
    const { signal } = job;
    const states = {};
    const status = (k, v) => {
      if (!signal.aborted) {
        states[k] = v;
        el('area-status').textContent = Object.entries(states)
          .map(([key, value]) => key + ' · ' + value)
          .join('\n');
      }
    };
    const buildName = t('Buildings', 'Rakennukset'),
      walkName = t('Walking network', 'Kävelyverkko');
    for (const inp of dialog.querySelectorAll('select,input,button:not(#area-close)')) inp.disabled = true;
    try {
      const buf = bounds.map((v, i) => v + (i < 2 ? -BUFFER : BUFFER));
      const [buildings, walks] = await Promise.all([
        readBuildings(bounds, { signal, progress: (v) => status(buildName, v) }).then((r) => {
          status(buildName, r.value.returnedCount + ' ✓');
          return r;
        }),
        (useSnapshot
          ? (async () => {
              status(walkName, t('Loading the city snapshot…', 'Luetaan kaupungin kävelyverkkoa…'));
              const value = await cityWalks.areaNetwork(buf);
              return {
                value,
                url: './atlas/espoo-walk.bin.gz',
                retrieved: new Date().toISOString(),
                transport: 'bundled',
                version: value.version
              };
            })()
          : readSource('walks', geographicBox(buf), parseWalks, {
              signal,
              progress: (v) => status(walkName, v)
            })
        ).then((r) => {
          status(walkName, r.value.nodes.length + ' ✓');
          return r;
        })
      ]);
      if (!buildings.value.complete)
        throw Error(
          t(
            'The building service returned a partial selection. Try a smaller square.',
            'Rakennuspalvelu palautti osittaisen aineiston. Kokeile pienempää ruutua.'
          )
        );
      const source = (r, name, licence, licenceUrl) => ({
        name,
        licence,
        licenceUrl,
        url: r.url,
        retrieved: r.retrieved,
        timestamp: r.value.timestamp,
        transport: r.transport,
        urls: r.urls,
        version: r.version,
        coverage: r.value.coverage
      });
      const data = await makeArea({
        bounds,
        records: buildings.value.buildings,
        network: walks.value,
        name: district.name,
        estimateMissing,
        areaPerUnit,
        calibrate: el('area-calibrate').checked,
        sources: [
          source(buildings, 'City of Espoo, GIS:Rakennukset', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'),
          source(walks, '© OpenStreetMap contributors', 'ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/')
        ]
      });
      signal.throwIfAborted();
      await storeArea(data);
      signal.throwIfAborted();
      openId(data.provenance.snapshot, scoring);
    } catch (err) {
      if (!signal.aborted)
        el('area-status').textContent =
          t('Study could not be built. ', 'Tutkimuksen luominen epäonnistui. ') + err.message;
    } finally {
      job.abort();
      job = null;
      for (const inp of dialog.querySelectorAll('select,input,button')) inp.disabled = false;
    }
  };
  return {
    open: setup,
    openAt(p) {
      point = [...p];
      camera = [...p];
      span = 5500;
      return setup();
    }
  };
}
