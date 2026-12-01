import { t, locale } from '../atlas/i18n.js';
import {
  $,
  fmt,
  options,
  getSaved,
  putSaved,
  destinationCell,
  tableHeader,
  rowInto,
  reading
} from './controls.js';
import { CITY_CATEGORIES } from './city-data.js';
import { recreationCategories, recreationLabels } from './recreation.js';
import {
  weeklyPopulation,
  weeklyKilometres,
  weekPreferences,
  weekProfiles,
  walkingPaces,
  chooseWeekProfile,
  setTripCount,
  histogramExtent,
  regularBins,
  splitWeek,
  toWalkUnit,
  toKilometres
} from './weekly-walks.js';

const names = {
  grocery: t('Groceries', 'Ruokakauppa'),
  rail: t('Train, metro or tram', 'Juna, metro tai ratikka'),
  bus: t('Bus stop', 'Bussipysäkki'),
  pharmacy: t('Pharmacy', 'Apteekki'),
  library: t('Library', 'Kirjasto'),
  kindergarten: t('Day care', 'Päiväkoti'),
  primary: t('Primary school', 'Alakoulu'),
  lowerSecondary: t('Lower secondary school', 'Yläkoulu'),
  upperSecondary: t('Upper secondary school', 'Lukio'),
  ...recreationLabels,
  custom: t('My places', 'Omat kohteet')
};
const key = 'espoo-weekly-walks-v1';
const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
function format(value, unit) {
  if (!Number.isFinite(value)) return '—';
  const smallest = unit === 'km' ? 0.1 : 1;
  const amount =
    value > 0 && value < smallest / 2
      ? '<' + decimal.format(smallest)
      : unit === 'km'
        ? decimal.format(value)
        : fmt(Math.round(value));
  return amount + ' ' + unit;
}
const share = (n, total) => (total ? decimal.format((100 * n) / total) + ' %' : '—');
const withinText = t('Within budget', 'Rajan sisällä'),
  overText = t('Over budget', 'Rajan yli');
const missingText = t('Missing route', 'Reitti puuttuu');
const withinColour = '#3047ad',
  overColour = '#bc6637',
  unknownColour = '#777e86';
const palette = Array.from({ length: 101 }, (_, i) => {
  const mix = (a, b) => Math.round(a + ((b - a) * i) / 100);
  return 'rgb(' + [mix(188, 48), mix(102, 71), mix(55, 173)].join(',') + ')';
});
const language = {
  'week-profile-label': t('My week', 'Oma viikko'),
  'week-editor-title': t('Trips and pace', 'Matkat ja tahti'),
  'week-trips-title': t('Round trips per week', 'Edestakaisia matkoja viikossa'),
  'week-pace-label': t('Walking pace', 'Kävelytahti'),
  'week-add-label': t('Add a destination', 'Lisää kohde'),
  'week-chart-title': t('Weekly walking in Espoo', 'Viikon kävelyt Espoossa'),
  'week-budget-label': t('Weekly budget', 'Viikkoraja'),
  'week-within-label': withinText,
  'week-over-label': overText,
  'week-missing-label': missingText,
  'week-axis-y': t('Apartments', 'Asuntoja'),
  'week-map-caption': t('Share of apartments within budget', 'Viikkorajan alittavien asuntojen osuus'),
  'week-unit-min': t('Minutes', 'Minuutit'),
  'week-unit-km': t('Kilometres', 'Kilometrit'),
  'week-chart-hint': t('Drag the line to set your budget.', 'Siirrä viivaa ja valitse viikkoraja.')
};

export function setupWeek(homes, cells, state, schedule) {
  const prefs = weekPreferences(getSaved(key, null), [...Object.keys(names), 'work1', 'work2']);
  const save = () => putSaved(key, prefs);
  const convert = (km) => toWalkUnit(km, prefs.unit, prefs.speed);
  const asKm = (value) => toKilometres(value, prefs.unit, prefs.speed);
  for (const [id, label] of Object.entries(language)) $(id).textContent = label;
  for (const unit of ['km', 'min']) {
    const button = $('week-unit-' + unit);
    button.ariaLabel = button.textContent;
    button.textContent = unit;
  }
  $('week-units').ariaLabel = t('Chart units', 'Kaavion yksikkö');
  $('week-range').ariaLabel = language['week-budget-label'];
  $('week-bars').ariaLabel = t(
    'Distribution of apartments by weekly walking',
    'Asuntojen jakauma viikon kävelymatkan mukaan'
  );
  let visits = [],
    population,
    split,
    extent = 0,
    scenarioKey,
    jobData,
    customData,
    recreationVersion,
    splitKey;
  let lastEditor = '',
    lastChart = '',
    lastMarker;
  const inputRows = new Map();
  function edit() {
    save();
    schedule();
  }
  for (const unit of ['km', 'min'])
    $('week-unit-' + unit).onclick = () => {
      if (prefs.unit === unit) return;
      const km = asKm(prefs.budget);
      prefs.unit = unit;
      prefs.budget = convert(km);
      extent = 0;
      edit();
    };
  const picker = $('week-profile');
  const examples = document.createElement('optgroup');
  examples.label = t('Example weeks', 'Esimerkkiviikot');
  for (const [id, profile] of Object.entries(weekProfiles)) {
    examples.append(new Option(t(profile.en, profile.fi), id));
  }
  const personal = new Option('', 'custom');
  picker.append(examples, personal);
  picker.onchange = () => {
    chooseWeekProfile(prefs, picker.value);
    if (prefs.profile === 'custom') $('week-editor').open = true;
    edit();
  };
  for (const pace of walkingPaces) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'walking-pace';
    radio.value = pace.speed;
    radio.checked = prefs.speed === pace.speed;
    radio.onchange = () => {
      prefs.speed = pace.speed;
      extent = 0;
      edit();
    };
    label.append(radio, t(pace.en, pace.fi));
    $('week-pace-options').append(label);
  }
  $('week-add').onchange = (e) => {
    const id = e.target.value;
    if (!id) return;
    if (id === 'add-workplace') {
      e.target.value = '';
      $('open-jobs').click();
      $('jobs').querySelector('.job-row:not(:has(.clear:enabled)) .job-query')?.focus();
      return;
    }
    setTripCount(prefs, id, 1);
    edit();
    requestAnimationFrame(() => inputRows.get(id)?.querySelector('button:last-child')?.focus());
  };
  const setBudget = (value) => {
    prefs.budget = value;
    edit();
  };
  const range = $('week-range');
  const step = () => (prefs.unit === 'km' ? 0.1 : 1);
  const fromPointer = (e) => {
    const bounds = range.getBoundingClientRect();
    const raw = (extent * (e.clientX - bounds.left)) / bounds.width;
    setBudget(Math.max(0, Math.min(extent, +(Math.round(raw / step()) * step()).toFixed(2))));
  };
  range.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    range.focus({ preventScroll: true });
    range.setPointerCapture(e.pointerId);
    fromPointer(e);
  };
  range.onpointermove = (e) => {
    if (range.hasPointerCapture(e.pointerId)) fromPointer(e);
    else {
      const bounds = range.getBoundingClientRect();
      const bin = Math.max(
        0,
        Math.min(regularBins - 1, Math.floor(((e.clientX - bounds.left) * regularBins) / bounds.width))
      );
      range.title = bars[bin].title;
    }
  };
  range.onpointerup = (e) => {
    if (range.hasPointerCapture(e.pointerId)) {
      fromPointer(e);
      range.releasePointerCapture(e.pointerId);
    }
  };
  range.onkeydown = (e) => {
    const directions = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -10,
      PageUp: 10
    };
    if (!(e.key in directions) && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    setBudget(
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? extent
          : Math.max(0, Math.min(extent, +(prefs.budget + directions[e.key] * step()).toFixed(2)))
    );
  };
  range.oninput = (e) => setBudget(Math.round(Number(e.target.value) / step()) * step());
  $('week-budget').onchange = (e) => {
    const n = e.target.valueAsNumber;
    if (Number.isFinite(n) && n >= 0 && n <= 1e6) setBudget(n);
    else e.target.value = Number(prefs.budget.toFixed(2));
  };
  function editor(available) {
    picker.value = prefs.profile;
    personal.text =
      prefs.profile === 'custom' || prefs.customTrips
        ? t('My custom week', 'Oma muokattu viikko')
        : t('Build my own week…', 'Koosta oma viikko…');
    const entries = Object.entries(available).filter(([id]) => Object.hasOwn(prefs.trips, id));
    const signature = JSON.stringify([available, entries.map(([id]) => id)]);
    if (signature !== lastEditor) {
      lastEditor = signature;
      inputRows.clear();
      $('week-trips').replaceChildren();
      for (const [id, label] of entries) {
        const row = document.createElement('div'),
          title = document.createElement('span'),
          stepper = document.createElement('div');
        row.className = 'trip-row';
        title.textContent = label;
        stepper.className = 'trip-stepper';
        const number = document.createElement('output');
        number.setAttribute('aria-label', label);
        for (const [sign, delta] of [
          ['−', -1],
          ['+', 1]
        ]) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = sign;
          btn.ariaLabel =
            (delta > 0 ? t('Add one trip', 'Lisää yksi matka') : t('Remove one trip', 'Vähennä yksi matka')) +
            ' · ' +
            label;
          btn.onclick = () => {
            setTripCount(prefs, id, Math.max(0, Math.min(99, prefs.trips[id] + delta)));
            edit();
          };
          if (delta > 0) stepper.append(number);
          stepper.append(btn);
        }
        row.append(title, stepper);
        $('week-trips').append(row);
        inputRows.set(id, stepper);
      }
      const others = Object.entries(available).filter(([id]) => !Object.hasOwn(prefs.trips, id));
      if (state.jobs.length < 2) others.push(['add-workplace', t('Workplace…', 'Työpaikka…')]);
      options($('week-add'), [['', t('+ Add destination', '+ Lisää kohde')], ...others], '');
      $('week-add').hidden = !others.length;
    }
    for (const [id, stepper] of inputRows) {
      const n = prefs.trips[id];
      stepper.children[0].disabled = !n;
      stepper.children[1].value = n;
      stepper.children[2].disabled = n === 99;
    }
    const trips = entries.reduce((sum, [id]) => sum + prefs.trips[id], 0);
    $('week-editor-summary').textContent = fmt(trips) + ' ' + t('trips / week', 'matkaa / vko');
  }
  function calculate(sources, revision) {
    const available = { ...names, ...Object.fromEntries(state.jobs.map((j) => [j.id, j.name])) };
    if (!state.includeCustom || !state.custom.length) delete available.custom;
    editor(available);
    const chosen = Object.entries(prefs.trips).filter(([id, n]) => n > 0 && Object.hasOwn(available, id));
    const signature = JSON.stringify(chosen);
    if (
      scenarioKey !== signature ||
      jobData !== sources.jobResult ||
      customData !== sources.custom ||
      recreationVersion !== revision
    ) {
      scenarioKey = signature;
      jobData = sources.jobResult;
      customData = sources.custom;
      recreationVersion = revision;
      visits = chosen.map(([id, count]) => {
        const i = CITY_CATEGORIES.indexOf(id),
          r = recreationCategories.indexOf(id);
        const distance =
          i >= 0
            ? (h) => h.distances[i]
            : r >= 0
              ? (h) => h.recreation?.[r]?.distanceMm
              : id === 'custom'
                ? (h, index) =>
                    index == null ? h.distances[CITY_CATEGORIES.length] : sources.custom?.distances[index]
                : (h, index) =>
                    (index == null ? sources.jobResult?.testHome : sources.jobResult?.homes.get(h.id))?.[id];
        return { id, count, distance };
      });
      population = weeklyPopulation(homes, visits);
      extent = 0;
      splitKey = null;
    }
    const pending = visits.some(
      ({ id }) =>
        (recreationCategories.includes(id) && !revision && !sources.recreationError) ||
        (id === 'custom' && sources.customPending) ||
        (id.startsWith('work') && sources.jobPending)
    );
    const status = !visits.length
      ? t('Add a weekly trip to see the map.', 'Lisää viikkoon matka, niin näet tulokset kartalla.')
      : pending
        ? t('Calculating walking routes…', 'Lasketaan kävelyreittejä…')
        : '';
    if (!extent || prefs.budget > extent + 1e-9)
      extent = histogramExtent(Math.max(convert(population.p95), prefs.budget, prefs.unit === 'km' ? 1 : 10));
    const nextSplit = [asKm(prefs.budget), asKm(extent)].join('/');
    if (splitKey !== nextSplit) {
      split = splitWeek(homes, cells.length, population, asKm(prefs.budget), asKm(extent));
      splitKey = nextSplit;
      lastChart = '';
    }
    return status;
  }

  const bars = [];
  for (let i = 0; i <= regularBins; i++) {
    const bar = document.createElement('div');
    bar.className = 'week-bar' + (i === regularBins ? ' overflow-bin' : '');
    const fill = document.createElement('i');
    bar.append(fill);
    $('week-bars').append(bar);
    bars.push(bar);
  }
  function chart(selectedKm, status, hasHome) {
    const text = fmt(population.measured),
      marker = convert(selectedKm);
    const tick = (n) => decimal.format(n);
    const summary =
      status ||
      (!population.measured
        ? t('No complete routes for these trips.', 'Näille matkoille ei ole kattavia reittitietoja.')
        : '');
    if (!lastChart || lastChart !== summary + '|' + prefs.unit + '|' + prefs.speed) {
      lastChart = summary + '|' + prefs.unit + '|' + prefs.speed;
      $('week-empty').textContent = summary;
      $('week-empty').hidden = !summary;
      $('week-chart-body').hidden = Boolean(summary);
      for (const unit of ['km', 'min'])
        $('week-unit-' + unit).setAttribute('aria-pressed', String(prefs.unit === unit));
      $('week-budget-unit').textContent = prefs.unit;
      range.max = extent;
      range.step = 'any';
      range.value = prefs.budget;
      range.setAttribute('aria-valuetext', format(prefs.budget, prefs.unit));
      $('week-budget').step = 'any';
      if (document.activeElement !== $('week-budget')) $('week-budget').value = +prefs.budget.toFixed(2);
      const counts = bars.map((_, i) => split.binOver[i] + split.binWithin[i]);
      const peak = Math.max(1, ...counts);
      const yStep = 10 ** Math.floor(Math.log10(peak));
      const ceiling = Math.ceil(peak / yStep) * yStep;
      $('week-ymax').textContent = fmt(ceiling);
      bars.forEach((bar, i) => {
        const fill = bar.firstElementChild;
        const blue = Math.max(0, Math.min(100, ((prefs.budget * regularBins) / extent - i) * 100));
        fill.style.height = (100 * counts[i]) / ceiling + '%';
        fill.style.background =
          blue === 0
            ? overColour
            : blue === 100
              ? withinColour
              : 'linear-gradient(to right,' +
                withinColour +
                ' ' +
                blue +
                '%,' +
                overColour +
                ' ' +
                blue +
                '%)';
        bar.title =
          (i === regularBins
            ? '>' + tick(extent)
            : tick((i * extent) / regularBins) + '–' + tick(((i + 1) * extent) / regularBins)) +
          ' ' +
          prefs.unit +
          ' · ' +
          fmt(counts[i]) +
          ' ' +
          t('apartments', 'asuntoa');
      });
      $('week-tick-mid').textContent = tick(extent / 2);
      $('week-tick-end').textContent = tick(extent) + ' ' + prefs.unit;
      $('week-tail').textContent = '>' + tick(extent);
      $('week-cutoff').style.left = (100 * prefs.budget) / extent + '%';
      $('week-within-count').textContent = share(split.under, population.measured);
      $('week-over-count').textContent = share(population.measured - split.under, population.measured);
      $('week-within-total').textContent = fmt(split.under);
      $('week-over-total').textContent = fmt(population.measured - split.under);
      $('week-missing-count').textContent = fmt(population.missing);
      $('week-totals').hidden = !visits.length || Boolean(status);
      $('week-announcement').textContent =
        status ||
        share(split.under, population.measured) +
          ' ' +
          withinText +
          ' · ' +
          fmt(split.under) +
          ' / ' +
          text +
          ' ' +
          t('apartments', 'asuntoa');
      $('week-totals').ariaLabel =
        t('Apartment counts. Complete routes', 'Asuntomäärät. Kattavat reitit') + ' ' + text;
      lastMarker = undefined;
    }
    const markerKey = [hasHome, marker, extent, prefs.unit, status].join('/');
    if (lastMarker !== markerKey) {
      lastMarker = markerKey;
      const show = hasHome && Number.isFinite(marker) && !status;
      $('week-marker').hidden = !show;
      $('week-marker').style.left =
        marker > extent ? 'calc(100% + var(--tail-width) / 2)' : (100 * marker) / extent + '%';
      $('week-selected').hidden = !hasHome || Boolean(status);
      $('week-selected').textContent =
        t('This home', 'Tämä koti') + ' · ' + (show ? format(marker, prefs.unit) : missingText);
    }
  }

  function render({ sources, revision, home, index, address, items, inspected, pinPending, cell }) {
    const status = calculate(sources, revision);
    const km = home
      ? index == null
        ? weeklyKilometres(home, visits, null)
        : population.distances[index]
      : NaN;
    chart(km, status, Boolean(home));
    $('map-title').closest('.score-cap').hidden = !home && !inspected && !pinPending;
    $('place-title').textContent = 'ESPOO';
    $('map-title').textContent = inspected
      ? address || t('Selected building', 'Valittu rakennus')
      : home || pinPending
        ? t('Your test point', 'Oma testipiste')
        : t('My walking week', 'Oma kävelyviikko');
    $('summary-score').textContent =
      home && Number.isFinite(km) ? format(convert(km), prefs.unit) + ' / ' + t('week', 'vko') : '';
    $('area-mean').hidden = !Number.isFinite(km);
    if (Number.isFinite(km)) {
      const diff = convert(km) - prefs.budget;
      const otherUnit = prefs.unit === 'km' ? 'min' : 'km';
      const difference =
        Math.abs(diff) < 1e-8
          ? t('At your budget', 'Viikkorajalla')
          : format(Math.abs(diff), prefs.unit) +
            ' ' +
            (diff > 0 ? t('over budget', 'yli viikkorajan') : t('under budget', 'alle viikkorajan'));
      $('area-mean').textContent =
        format(toWalkUnit(km, otherUnit, prefs.speed), otherUnit) + ' · ' + difference;
    }
    $('home-score').textContent = '';
    $('home-description').textContent = pinPending
      ? t('Calculating walks…', 'Lasketaan reittejä…')
      : !home && inspected
        ? t('No apartments recorded here.', 'Rakennukseen ei ole kirjattu asuntoja.')
        : address || '';
    const active = items.filter((d) => visits.some((v) => v.id === d.key));
    if (Number.isFinite(km) && active.length > 1) {
      const weeklyDistance = (d) => (d.distance * prefs.trips[d.key] * 2) / 1e6;
      const longest = active.reduce((a, b) => (weeklyDistance(a) >= weeklyDistance(b) ? a : b));
      $('home-description').textContent =
        t('Most walking', 'Eniten kävelyä') +
        ' · ' +
        (names[longest.key] || longest.site?.name || longest.title) +
        ' · ' +
        format(convert(weeklyDistance(longest)), prefs.unit) +
        ' / ' +
        t('week', 'vko');
    }
    $('home-description').hidden = !$('home-description').textContent;
    $('home-head').closest('table').hidden = !active.length;
    tableHeader('home-head', [
      t('Destination', 'Kohde'),
      t('One way', 'Yhteen suuntaan'),
      t('Trips / week', 'Matkaa / vko'),
      t('Weekly total', 'Viikossa')
    ]);
    $('home-dist').replaceChildren();
    for (const d of active) {
      const n = prefs.trips[d.key],
        distance = d.distance,
        known = Number.isFinite(distance) && distance >= 0;
      const pair = (km) => format(toWalkUnit(km, 'min', prefs.speed), 'min') + ' · ' + reading(km * 1e6);
      const name = document.createElement('span');
      name.textContent = names[d.key] || d.title;
      if (d.site) {
        const detail = document.createElement('small');
        detail.append(destinationCell(d.site, d.key));
        name.append(detail);
      }
      rowInto($('home-dist'), [
        name,
        known ? pair(distance / 1e6) : d.pending ? t('Calculating…', 'Lasketaan…') : missingText,
        fmt(n),
        known ? pair((2 * n * distance) / 1e6) : '—'
      ]);
    }
    $('week-map-key').hidden = Boolean(status) || !population.measured;
    $('week-cell').hidden = cell == null || Boolean(status);
    if (cell != null)
      $('week-cell').textContent = t('Selected grid cell', 'Valittu karttaruutu') + ' · ' + cellText(cell);
    return {
      colourScale:
        visits.length && !status
          ? {
              colour: (fraction) =>
                Number.isFinite(fraction) ? palette[Math.round(fraction * 100)] : unknownColour
            }
          : null,
      individualPercentiles: false,
      homeResult: (i) =>
        !Number.isFinite(population.distances[i])
          ? NaN
          : Number(population.distances[i] <= asKm(prefs.budget) + 1e-10),
      cellResult: (i) => split.within[i] / split.measured[i],
      cellSelectable: () => true,
      tooltip: (hit) =>
        hit.homeIndex != null
          ? Number.isFinite(population.distances[hit.homeIndex])
            ? format(convert(population.distances[hit.homeIndex]), prefs.unit) + ' / ' + t('week', 'vko')
            : missingText
          : hit.cellIndex != null
            ? cellText(hit.cellIndex)
            : ''
    };
  }
  function cellText(i) {
    if (!split.measured[i]) return t('No complete routes in this cell', 'Ruudusta puuttuu reittitietoja');
    return (
      fmt(split.within[i]) +
      ' / ' +
      fmt(split.measured[i]) +
      ' ' +
      t('apartments within budget', 'asuntoa viikkorajan sisällä')
    );
  }
  function includeWorkplace(id) {
    if (!prefs.trips[id]) setTripCount(prefs, id, 1);
    $('week-editor').open = true;
    edit();
    requestAnimationFrame(() => inputRows.get(id)?.querySelector('button:last-child')?.focus());
  }
  return { render, prefs, includeWorkplace };
}
