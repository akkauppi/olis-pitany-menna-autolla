import { t } from '../atlas/i18n.js';
import { searchEspooAddress } from '../atlas/address.js';
import { project } from '../atlas/spatial.js';
import { workplaceWalks } from '../atlas/workplaces.js';

function contains(ring, [x, y]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = ring[i - 1],
      [c, d] = ring[i];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
  }
  return inside;
}
const $ = (id) => document.getElementById(id);
export function setupJobs(data, state, { save, point, onResult }) {
  $('jobs-title').textContent = t(
    'Personalise with one or two workplaces',
    'Muokkaa pisteitä yhdellä tai kahdella työpaikalla'
  );
  $('jobs-explain').textContent = t(
    'Enter an Espoo address or coordinates. Choose how important each workplace is to you. The first calculation loads a citywide walking network. Address searches go to the Helsinki Metropolitan Area Service Map when you press Search. Saved places stay in this browser and are included in your score export.',
    'Syötä espoolainen osoite tai koordinaatit. Valitse kummallekin työpaikalle sen tärkeys. Ensimmäinen laskenta lataa koko kaupungin kävelyverkon. Osoite lähetetään pääkaupunkiseudun palvelukartalle vasta, kun painat Hae. Paikat tallentuvat tähän selaimeen ja sisältyvät ladattavaan pistetiedostoon.'
  );
  $('work-limit-label').textContent = t('Workplace walking limit', 'Työmatkan kävelyraja');
  $('work-limit').value = state.workLimit;
  let generation = 0,
    result = null,
    districts,
    loading = false,
    cacheKey = '';
  async function update() {
    const test = point(),
      jobs = state.jobs.map(({ id, lon, lat }) => ({ id, lon, lat }));
    const key = JSON.stringify([jobs, test]);
    if (cacheKey === key && (result || loading)) {
      onResult(result, loading);
      return;
    }
    cacheKey = key;
    const version = ++generation;
    if (!jobs.length) {
      loading = false;
      result = null;
      $('jobs-status').textContent = '';
      onResult(result, false);
      return;
    }
    loading = true;
    onResult(null, true);
    $('jobs-status').textContent = t(
      'Calculating workplace walks on the Espoo network…',
      'Lasketaan työmatkoja Espoon kävelyverkossa…'
    );
    try {
      const next = await workplaceWalks(data, jobs, test);
      if (version !== generation) return;
      loading = false;
      result = next;
      $('jobs-status').textContent =
        t('Walking distances calculated locally. Network ', 'Kävelymatkat laskettu paikallisesti. Verkko ') +
        next.version;
      const missing = next.jobs
        .filter((j) => j.status !== 'snapped')
        .map((j) => state.jobs.find((v) => v.id === j.id)?.name);
      if (missing.length)
        $('jobs-status').textContent +=
          ' ' +
          missing.join(', ') +
          ' · ' +
          t(
            'no mapped walking vertex within 250 m. Personalised scores need a connected workplace or a zero weight.',
            'ei kävelyverkon solmua 250 metrin säteellä. Pisteitä varten siirrä työpaikkaa tai valitse sen tärkeydeksi 0.'
          );
      onResult(result, false);
    } catch (e) {
      if (version !== generation) return;
      cacheKey = '';
      result = null;
      loading = false;
      $('jobs-status').textContent =
        t('Workplace routes unavailable. ', 'Työmatkareittejä ei saatu. ') + e.message;
      onResult(null, false);
    }
  }
  $('work-limit').onchange = () => {
    state.workLimit = +$('work-limit').value;
    save();
    onResult(result, loading);
  };
  for (let i = 1; i <= 2; i++) {
    const id = 'work' + i,
      job = state.jobs.find((j) => j.id === id);
    const row = document.createElement('div');
    row.className = 'job-row';
    row.dataset.job = id;
    row.innerHTML = `<label>${t('Workplace', 'Työpaikka')} ${i} · ${t('street address', 'katuosoite')}<span class="address-search"><input class="job-query" maxlength="100" placeholder="Otakaari 1"><button type="button" class="find">${t('Search', 'Hae')}</button></span></label>
    <label>${t('Latitude', 'Leveysaste')}<input type="number" step="any" class="lat" placeholder="60.18"></label><label>${t('Longitude', 'Pituusaste')}<input type="number" step="any" class="lon" placeholder="24.83"></label>
    <label>${t('Importance', 'Tärkeys')} <select class="job-weight">${[0, 1, 2, 3, 4, 5].map((n) => '<option>' + n + '</option>').join('')}</select></label>
    <div class="address-results"></div><div class="btns"><button type="button" class="use">${t('Use this workplace', 'Käytä työpaikkaa')}</button><button type="button" class="clear">${t('Remove', 'Poista')}</button></div><p class="job-feedback explain" role="status"></p>`;
    $('job-rows').append(row);
    const field = (s) => row.querySelector('.' + s),
      weight = field('job-weight'),
      lat = field('lat'),
      lon = field('lon'),
      query = field('job-query'),
      feedback = field('job-feedback');
    weight.value = job?.weight ?? 3;
    lat.value = job?.lat ?? '';
    lon.value = job?.lon ?? '';
    query.value = job?.name ?? '';
    field('clear').disabled = !job;
    let controller;
    function choose(candidate) {
      query.value = candidate.label;
      lat.value = candidate.lat;
      lon.value = candidate.lon;
      field('address-results').replaceChildren();
    }
    field('find').onclick = async () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      field('address-results').replaceChildren();
      feedback.textContent = t('Searching…', 'Haetaan…');
      try {
        const list = await searchEspooAddress(query.value, signal);
        if (signal.aborted) return;
        feedback.textContent = list.length
          ? t('Choose a match, then apply the workplace.', 'Valitse osoite ja ota työpaikka käyttöön.')
          : t(
              'No Espoo address found. You can enter coordinates.',
              'Osoitetta ei löytynyt Espoosta. Voit antaa koordinaatit.'
            );
        for (const c of list) {
          const btn = document.createElement('button');
          btn.textContent = c.label;
          btn.onclick = () => choose(c);
          field('address-results').append(btn);
        }
      } catch {
        if (!signal.aborted)
          feedback.textContent = t(
            'Address search unavailable. Enter coordinates or retry.',
            'Osoitehaku ei vastaa. Syötä koordinaatit tai yritä uudelleen.'
          );
      }
    };
    query.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        field('find').click();
      }
    };
    field('use').onclick = async () => {
      try {
        const p = [lon.valueAsNumber, lat.valueAsNumber];
        if (!p.every(Number.isFinite))
          throw Error(
            t('Enter coordinates or choose a search result.', 'Anna koordinaatit tai valitse hakutulos.')
          );
        districts ??=
          globalThis.ATLAS_DISTRICTS || (await fetch('./atlas/districts.json').then((r) => r.json()));
        const xy = project(p);
        if (!districts.districts.some((d) => d.rings.reduce((v, r) => v !== contains(r, xy), false)))
          throw Error(t('Choose a workplace in Espoo.', 'Valitse työpaikka Espoosta.'));
        state.jobs = state.jobs
          .filter((j) => j.id !== id)
          .concat({
            id,
            name: query.value.trim() || t('Workplace ', 'Työpaikka ') + i,
            lon: p[0],
            lat: p[1],
            weight: +weight.value
          })
          .sort((a, b) => a.id.localeCompare(b.id));
        field('clear').disabled = false;
        feedback.textContent = t('Applied.', 'Käytössä.');
        save();
        update();
      } catch (e) {
        feedback.textContent = e.message;
      }
    };
    field('clear').onclick = () => {
      controller?.abort();
      state.jobs = state.jobs.filter((j) => j.id !== id);
      lat.value = lon.value = query.value = '';
      feedback.textContent = '';
      field('clear').disabled = true;
      field('address-results').replaceChildren();
      save();
      update();
    };
    weight.onchange = () => {
      const j = state.jobs.find((j) => j.id === id);
      if (j) {
        j.weight = +weight.value;
        save();
        onResult(result, loading);
      }
    };
  }
  return { start: update, refreshPoint: update };
}
