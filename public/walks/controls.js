import { locale, t } from '../atlas/i18n.js';
import { HOME_PROFILES, SCHOOL_STAGES, schoolWeights } from '../atlas/service-score.js';
const modeParams = new URLSearchParams(globalThis.location?.search);
export const geekMode = (modeParams.get('geek') ?? modeParams.get('pro')) === '1';
export function otherModeURL(href) {
  const url = new URL(href);
  if (url.searchParams.has('week') || url.searchParams.has('sites')) {
    const params = new URLSearchParams();
    for (const key of ['lang', 'building', 'district']) {
      if (url.searchParams.has(key)) params.set(key, url.searchParams.get(key));
    }
    url.search = params;
    url.hash = '';
  }
  if (geekMode) url.searchParams.delete('geek');
  else url.searchParams.set('geek', '1');
  return url.href;
}
export const $ = (id) => document.getElementById(id);
export const fmt = (n) => n.toLocaleString(locale);
export const labels = {
  grocery: t('Groceries', 'Ruokakaupat'),
  pharmacy: t('Pharmacies', 'Apteekit'),
  library: t('Public libraries', 'Yleiset kirjastot'),
  primary: t('Primary school (grades 1–6)', 'Ala-aste (luokat 1–6)'),
  lowerSecondary: t('Lower secondary school (grades 7–9)', 'Yläaste (luokat 7–9)'),
  upperSecondary: t('General upper secondary school', 'Lukio'),
  kindergarten: t('Day care', 'Päiväkodit'),
  bus: t('Bus stops', 'Bussipysäkit'),
  rail: t('Rail, metro and tram', 'Juna, metro ja raitiovaunu'),
  custom: t('Your places', 'Omat kohteet')
};
export const cats = Object.keys(labels);
export function destinationName(site) {
  if (!site) return '—';
  const modeNames = { metro: t('metro', 'metro'), train: t('train', 'juna'), tram: t('tram', 'raitiovaunu') };
  const ref =
    site.pointSource === 'entrance' && site.ref ? t('entrance ', 'sisäänkäynti ') + site.ref : site.ref;
  const detail = [modeNames[site.mode], ref].filter(Boolean).join(' · ');
  return [site.name || site.id, detail].filter(Boolean).join(' · ');
}
export function destinationCell(site, category) {
  const title = destinationName(site);
  const url = site?.source === 'servicemap'
    ? 'https://palvelukartta.espoo.fi/' + t('en', 'fi') + '/unit/' + site.id.split('/')[1]
    : site?.evidence?.find((item) => item.startsWith('https://'));
  if (!url) return title;
  const div = document.createElement('div'), link = document.createElement('a');
  link.href = url;
  link.textContent = title;
  div.append(link);
  const gradeLabel = site.schoolLevels && (category === 'upperSecondary'
    ? t('General upper secondary', 'Lukio')
    : t('Grades ', 'Luokat ') + site.grades.replace('-', '–'));
  if (site.address || gradeLabel) {
    const detail = document.createElement('small');
    detail.textContent = [gradeLabel, site.address].filter(Boolean).join(' · ');
    div.append(detail);
  }
  return div;
}
export function options(el, rows, selected) {
  el.replaceChildren(
    ...rows.map(([v, label]) => new Option(label, v, false, String(v) === String(selected)))
  );
}
export function reading(millimetres) {
  if (!Number.isFinite(millimetres)) return t('No mapped route', 'Ei reittiä verkossa');
  const m = millimetres / 1000;
  return m < 1000
    ? fmt(Math.round(m)) + ' m'
    : (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 }) + ' km';
}
export function getSaved(key, otherwise) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? otherwise;
  } catch {
    return otherwise;
  }
}
export function putSaved(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private and quota-limited storage can still run a study. */
  }
}
export function download(object) {
  const report = { ...object, dataLicenceNotice: 'https://akkauppi.github.io/olis-pitany-menna-autolla/data-sources.html' };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'espoo-walking-scores.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
export function tableHeader(id, columns) {
  const tr = document.createElement('tr');
  for (const col of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = col;
    tr.append(th);
  }
  $(id).replaceChildren(tr);
}
export function rowInto(tbody, items) {
  const tr = document.createElement('tr');
  for (const item of items) {
    const td = tr.insertCell();
    if (item instanceof Node) td.append(item);
    else td.textContent = item;
  }
  tbody.append(tr);
}

export function validSavedCityPreferences(state) {
  const weight = n => Number.isFinite(n) && n >= 0;
  for (const key of ['weights','recreationWeights']) if (key in state &&
    (!state[key] || typeof state[key] !== 'object' || Array.isArray(state[key]) || !Object.values(state[key]).every(weight))) return false;
  for (const key of ['limit','workLimit']) if (key in state && (!Number.isFinite(state[key]) || state[key]<=0)) return false;
  if ('jobs' in state && (!Array.isArray(state.jobs) || !state.jobs.every(j => j && weight(j.weight) &&
      ['work1','work2'].includes(j.id) && Number.isFinite(j.lat) && Number.isFinite(j.lon)))) return false;
  if (state.schoolShares !== undefined) {
    if (!Array.isArray(state.schoolShares) || state.schoolShares.length !== 3 || !state.schoolShares.every(weight)) return false;
    if (state.schoolShares.every(v=>v===0) && ((state.weights?.school ?? 0)>0 || SCHOOL_STAGES.some(k=>(state.weights?.[k] ?? 0)>0))) return false;
  }
  return true;
}

export function settings(saveKey, previousKey, temporary = false) {
  let state = temporary ? {} : getSaved(saveKey, previousKey ? getSaved(previousKey, {}) : {});
  const city = saveKey === 'espoo-city-settings';
  const earlierKey = 'espoo-walk-preferences-v1';
  const preferenceKey = city ? 'espoo-city-preferences-v2' : earlierKey;
  const current = temporary ? null : getSaved(preferenceKey, null);
  const previous = !temporary && city && !current ? getSaved(earlierKey, null) : null;
  const preferenceFields = ['rule', 'limit', 'profile', 'weights', 'schoolShares', 'jobs', 'workLimit', 'colourMode'];
  const preferences = () => Object.fromEntries(preferenceFields.map((k) => [k, state[k]]));
  function save() {
    if (temporary) return;
    putSaved(
      saveKey,
      Object.fromEntries(Object.entries(state).filter(([k]) => !preferenceFields.includes(k)))
    );
    const next = preferences();
    if (!geekMode) next.rule = getSaved(preferenceKey, {}).rule ?? studyRule;
    putSaved(preferenceKey, next);
  }
  state = { ...state, ...(current ?? previous ?? {}) };
  if (city && !current) state.colourMode = 'fixed';
  if (city && !validSavedCityPreferences(state)) {
    for (const key of [...preferenceFields, 'recreationWeights']) delete state[key];
    state.restoreNotice = 'invalid_preferences';
  }
  const studyRule = ['threshold', 'decay', 'smooth'].includes(state.rule) ? state.rule : 'smooth';
  const defaults = HOME_PROFILES.find((v) => v.id === state.profile) || HOME_PROFILES[0];
  state = {
    mode: 'homes',
    limit: 500,
    profile: defaults.id,
    colourMode: 'relative',
    weights: { ...defaults.weights },
    custom: [],
    portfolio: [],
    filter: 'all',
    includeCustom: false,
    jobs: [],
    workLimit: 3000,
    ...state,
    rule: geekMode ? studyRule : 'smooth'
  };
  if (Object.hasOwn(state.weights, 'transit')) {
    const { transit, ...old } = state.weights;
    const bus = state.profile === 'custom' ? Math.ceil(transit / 2) : defaults.weights.bus;
    state.weights = { ...old, bus, rail: state.profile === 'custom' ? transit - bus : defaults.weights.rail };
  }
  if (Object.hasOwn(state.weights, 'school')) {
    const { school, ...other } = state.weights;
    // Reproduce the historical integer split for a previously saved single school slider.
    state.weights = { ...Object.fromEntries(SCHOOL_STAGES.map((k, i) => [k, Math.floor((Number(school) + 2 - i) / 3)])), ...other };
    delete state.schoolShares;
  }
  if (!Array.isArray(state.schoolShares) || state.schoolShares.length !== 3 ||
      !state.schoolShares.every(s => Number.isInteger(s) && s >= 0 && s <= 5)) {
    const old = SCHOOL_STAGES.map(k => state.weights[k] || 0);
    state.schoolShares = old.every(v => v === old[0]) ? [1, 1, 1] : old;
  }
  if (state.filter === 'school') state.filter = 'all';
  if (city && !['relative','fixed','evidence'].includes(state.colourMode)) state.colourMode = 'fixed';
  if (!city && state.colourMode !== 'fixed') state.colourMode = 'relative';
  if (state.filter === 'transit') state.filter = 'all';
  save();
  return { state, save };
}

export function readingLink(target) {
  const link = $('reading-link');
  link.hidden = !target;
  if (!target) return;
  link.setAttribute('href', '#' + target);
  link.textContent = {
    'home-reading': t('Walks and score calculation ↓', 'Kävelymatkat ja pistelaskelma ↓'),
    'cell-calculation': t('Grid cell calculation ↓', 'Karttaruudun laskelma ↓'),
    'site-reading': t('View ranking ↓', 'Kohteiden vertailu ↓'),
    'building-inspector': t('Building details ↓', 'Rakennuksen tiedot ↓')
  }[target];
}

export function profileControls(state, save, render, schedule, extraLabels = {}, extraControl = null) {
  const profileInputs = new Map();
  function switchProfile(id) {
    delete state.restoreNotice;
    const p = HOME_PROFILES.find((p) => p.id === id);
    if (p) {
      state.profile = id;
      state.weights = { ...p.weights };
      if (Object.keys(extraLabels).length) state.recreationWeights = {};
      state.schoolShares = [1, 1, 1];
    } else if (id === 'custom') state.profile = 'custom';
    save();
    render();
  }
  options(
    $('profile'),
    [
      ...HOME_PROFILES.map((p) => [p.id, t(p.label, p.labelFi)]),
      ['custom', t('My priorities', 'Omat valinnat')]
    ],
    state.profile
  );
  const schoolLabel = t('Schools', 'Koulut');
  const titles = { ...labels, ...extraLabels };
  const main = Object.keys(titles).filter(k => !SCHOOL_STAGES.includes(k) || k === 'primary').map(k => k === 'primary' ? 'schools' : k);
  const schoolTotal = () => Math.round(SCHOOL_STAGES.reduce((sum, k) => sum + (state.weights[k] || 0), 0));
  const workplace = key => state.jobs.find(j => j.id === key);
  const valueFor = key => workplace(key) ? workplace(key).weight : key === 'schools' ? schoolTotal() : SCHOOL_STAGES.includes(key)
    ? state.schoolShares[SCHOOL_STAGES.indexOf(key)] : (Object.hasOwn(extraLabels, key) ? state.recreationWeights?.[key] : state.weights[key]) || 0;
  function setImportance(key, value) {
    value = Number(value);
    if (!Number.isFinite(value) || value < 0) return;
    const stage = SCHOOL_STAGES.indexOf(key);
    if (stage >= 0 || key === 'schools') {
      let total = key === 'schools' ? value : schoolTotal();
      if (stage >= 0) state.schoolShares[stage] = value;
      if (!state.schoolShares.some(Boolean) && total > 0 && Object.keys(extraLabels).length) {
        // Keep the budget visible while the person corrects the invalid subdivision.
        state.profile = 'custom';
        save();
        schedule();
        return;
      }
      if (!state.schoolShares.some(Boolean)) {
        total = 0;
        state.schoolShares = [1, 1, 1];
      }
      Object.assign(state.weights, schoolWeights(total, state.schoolShares));
    } else if (workplace(key)) workplace(key).weight = value;
    else if (Object.hasOwn(extraLabels, key)) state.recreationWeights[key] = value;
    else state.weights[key] = value;
    state.profile = 'custom';
    save();
    schedule();
  }
  options($('calc-category'), main.map(k => [k, k === 'schools' ? schoolLabel : titles[k]]), main[0]);
  const importance = $('calc-importance');
  function syncImportance() {
    const key = $('calc-category').value;
    const max = key === 'schools' ? Math.max(5, schoolTotal()) : 5;
    if (importance.options.length !== max + 1)
      options(importance, Array.from({ length: max + 1 }, (_, n) => [n, String(n)]), valueFor(key));
    importance.value = valueFor(key);
  }
  $('calc-category').onchange = syncImportance;
  importance.onchange = () => setImportance($('calc-category').value, importance.value);
  function slider(key, name, parent) {
    const school = key === 'schools';
    const label = document.createElement(school ? 'div' : 'label');
    label.className = 'weight';
    const caption = document.createElement(school ? 'button' : 'span');
    if (school) {
      caption.type = 'button';
      caption.className = 'school-toggle';
      caption.setAttribute('aria-label', t('Schools, adjust stages', 'Koulut, muuta kouluasteiden osuuksia'));
      caption.setAttribute('aria-expanded', 'false');
      caption.setAttribute('aria-controls', 'school-stages');
      caption.onclick = () => {
        const stages = $('school-stages');
        stages.hidden = !stages.hidden;
        caption.setAttribute('aria-expanded', String(!stages.hidden));
      };
    }
    caption.textContent = name;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = 0;
    input.max = 5;
    input.step = 1;
    input.setAttribute('aria-label', name);
    const out = document.createElement('output');
    label.append(caption, input, out);
    parent.append(label);
    profileInputs.set(key, [input, out]);
    input.oninput = () => {
      out.textContent = input.value;
      setImportance(key, input.value);
    };
  }
  const extra = document.createElement('details');
  const extraStatus = document.createElement('small');
  if (Object.keys(extraLabels).length) {
    const title = document.createElement('summary');
    title.textContent = t('Shores and parks', 'Rannat ja puistot');
    title.append(extraStatus);
    extra.className = 'recreation-priorities';
    extra.open = true;
    extra.append(title);

  }
  for (const key of main) {
    if (Object.hasOwn(extraLabels, key)) {
      if (!extra.isConnected) $('weights').append(extra);
      slider(key, titles[key], extra);
      continue;
    }
    slider(key, key === 'schools' ? schoolLabel : titles[key], $('weights'));
    if (key !== 'schools') continue;
    const details = document.createElement('div'), note = document.createElement('p');
    details.id = 'school-stages';
    details.className = 'school-stages';
    details.hidden = true;
    note.textContent = t('These shares divide the school importance. Equal shares give each stage one third.',
      'Koulujen tärkeys jaetaan näiden osuuksien mukaan. Yhtä suurilla osuuksilla jokainen kouluaste saa kolmasosan.');
    details.append(note);
    for (const stage of SCHOOL_STAGES) slider(stage, labels[stage], details);
    $('weights').append(details);
  }
  if (extraControl) extra.append(extraControl);
  let jobControlsKey = '';
  const jobWeights = document.createElement('div');
  if (Object.keys(extraLabels).length) $('weights').append(jobWeights);
  function syncJobWeights() {
    if (!jobWeights.isConnected) return;
    const signature = JSON.stringify(state.jobs.map(j => [j.id, j.name]));
    if (signature !== jobControlsKey) {
      jobControlsKey = signature;
      for (const [key, [input]] of profileInputs) if (jobWeights.contains(input)) profileInputs.delete(key);
      jobWeights.replaceChildren();
      const select = $('calc-category'), selected = select.value;
      for (const option of [...select.options]) if (option.dataset.job) option.remove();
      for (const job of state.jobs) {
        const name = t('Workplace', 'Työpaikka') + ' · ' + job.name;
        slider(job.id, name, jobWeights);
        const option = new Option(name, job.id);
        option.dataset.job = job.id;
        select.add(option);
      }
      if ([...select.options].some(option => option.value === selected)) select.value = selected;
    }
    for (const job of state.jobs) {
      const field = $('job-rows').querySelector('[data-job="'+job.id+'"] .job-weight');
      if (field) field.value = job.weight;
    }
  }
  $('rule').hidden = $('rule-label').hidden = $('rule-help').hidden = !geekMode;
  options(
    $('rule'),
    [
      ['smooth', t('Gradual · half credit at target', 'Liukuva · tavoitematkalla puolet pisteistä')],
      ['threshold', t('Within the limit · full credit', 'Rajan sisällä · täydet pisteet')],
      ['decay', t('Linear · zero at the limit', 'Lineaarinen · rajalla nolla pistettä')]
    ],
    state.rule
  );
  $('profile').onchange = () => switchProfile($('profile').value);
  $('rule').onchange = () => {
    state.rule = $('rule').value;
    save();
    render();
  };
  return () => {
    const smooth = state.rule === 'smooth';
    $('limit-label').textContent =
      state.mode === 'sites' || !smooth
        ? t('Walking limit', 'Kävelymatkan raja')
        : t('Target walk', 'Tavoitekävelymatka');
    $('work-limit-label').textContent = smooth
      ? t('Target commute walk', 'Työmatkan tavoitepituus')
      : t('Workplace walking limit', 'Työmatkan kävelyraja');
    $('profile').value = state.profile;
    syncJobWeights();
    if (jobWeights.isConnected) $('work-limit').closest('label').hidden = !state.jobs.some(j => j.weight > 0);
    syncImportance();
    const active = Object.keys(extraLabels).filter(key => valueFor(key) > 0).length;
    extraStatus.textContent = active ? active + '/' + Object.keys(extraLabels).length + t(' in score', ' pisteissä') : t('Off', 'Ei pisteissä');
    const profileName = $('profile').selectedOptions[0]?.textContent;
    $('options-current').textContent = [state.mode === 'homes' && profileName, fmt(state.limit) + ' m']
      .filter(Boolean).join(' · ');
    for (const [key, [input, out]] of profileInputs) {
      input.max = key === 'schools' ? Math.max(5, schoolTotal()) : 5;
      input.value = valueFor(key);
      out.textContent = input.value;
    }
  };
}
