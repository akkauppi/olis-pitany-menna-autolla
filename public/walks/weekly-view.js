import { t, locale } from '../atlas/i18n.js';
import {
  $,
  fmt,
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
  histogramBin,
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
// The chart, buildings and apartment-weighted cell means share these bin colours.
const stops = [[88, 184, 165], [38, 117, 152], [47, 34, 88]];
const histogramColours = Array.from({ length: regularBins + 1 }, (_, bin) => {
  const position = (bin / regularBins) * (stops.length - 1);
  const i = Math.min(Math.floor(position), stops.length - 2);
  const rgb = stops[i].map((v, channel) => Math.round(v + (stops[i + 1][channel] - v) * (position - i)));
  return 'rgb(' + rgb.join(',') + ')';
});
const histogramRamp = 'linear-gradient(to right,' + histogramColours.join(',') + ')';
const language = {
  'week-profile-label': t('My week', 'Oma viikko'),
  'week-trips-title': t('Round trips per week', 'Edestakaisia matkoja viikossa'),
  'week-pace-label': t('Walking pace', 'Kävelytahti'),
  'week-edit-trips': t('Edit weekly trips ↓', 'Muokkaa viikon matkoja ↓'),
  'week-show-chart': t('Back to histogram ↑', 'Takaisin jakaumaan ↑'),
  'week-add-job': t('Add a workplace', 'Lisää työpaikka'),
  'week-places': t('Manage my places', 'Muokkaa omia kohteita'),
  'week-colours-title': t('Map colours', 'Kartan värit'),
  'week-colour-cutoff': t('Cutoff', 'Viikkoraja'),
  'week-colour-histogram': t('Histogram scale', 'Jakauman asteikko'),
  'week-chart-title': t('Weekly walking in Espoo', 'Viikon kävelyt Espoossa'),
  'week-budget-label': t('Weekly budget', 'Viikkoraja'),
  'week-within-label': withinText,
  'week-over-label': overText,
  'week-missing-label': missingText,
  'week-axis-y': t('Apartments', 'Asuntoja'),
  'week-unit-min': t('Minutes', 'Minuutit'),
  'week-unit-km': t('Kilometres', 'Kilometrit'),
  'week-chart-hint': t('Drag the line to set your budget.', 'Siirrä viivaa ja valitse viikkoraja.')
};

export function setupWeek(homes, cells, state, schedule, saveState, shared) {
  const prefs = weekPreferences(shared ? shared.prefs : getSaved(key, null), [...Object.keys(names), 'work1', 'work2']);
  let sharedAxis = shared?.axis ?? 0;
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
    sharedAxis = 0;
    if (!shared) putSaved(key, prefs);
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
  for (const mode of ['cutoff', 'histogram'])
    $('week-colour-' + mode).onclick = () => {
      prefs.mapColours = mode;
      edit();
    };
  // On narrow screens the full editor follows the map, with a shortcut beside the profile.
  const compact = matchMedia('(max-width: 760px), (max-width: 900px) and (min-height: 501px)');
  const placeTargets = () => {
    const targets = $('week-targets');
    if (compact.matches) $('home-reading').before(targets);
    else $('week-routine').append(targets);
  };
  placeTargets();
  compact.addEventListener('change', placeTargets);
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
    if (compact.matches && picker.value === 'custom') $('week-targets').focus();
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
    const description = document.createElement('span');
    const rate = document.createElement('small');
    rate.textContent = decimal.format(pace.speed) + ' km/h';
    description.append(t(pace.en, pace.fi), rate);
    label.append(radio, description);
    $('week-pace-options').append(label);
  }
  $('week-add-job').onclick = () => {
    $('open-jobs').click();
    $('jobs').querySelector('.job-row:not(:has(.clear:enabled)) .job-query')?.focus();
  };
  $('week-places').onclick = () => {
    $('sites-mode').click();
    const category = $('business-category');
    category.value = 'custom';
    category.dispatchEvent(new Event('change'));
    $('site-search').value = '';
    $('site-search').dispatchEvent(new Event('input'));
    $('map-options').open = true;
    requestAnimationFrame(() => $('drop-site').focus());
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
    const entries = Object.entries(available);
    const signature = JSON.stringify(entries);
    if (signature !== lastEditor) {
      lastEditor = signature;
      inputRows.clear();
      $('week-trips').replaceChildren();
      for (const [id, label] of entries) {
        const row = document.createElement('div'),
          title = document.createElement(id === 'custom' ? 'label' : 'span'),
          stepper = document.createElement('div');
        row.className = 'trip-row';
        title.textContent = label;
        if (id === 'custom') {
          const include = document.createElement('input');
          include.type = 'checkbox';
          include.id = 'week-include-places';
          include.ariaLabel = t('Include my places in this week', 'Käytä omia kohteita tässä viikossa');
          include.onchange = () => {
            state.includeCustom = include.checked;
            saveState();
            schedule();
          };
          title.prepend(include);
        }
        stepper.className = 'trip-stepper';
        const number = document.createElement('input');
        number.type = 'number';
        number.min = '0';
        number.max = '99';
        number.inputMode = 'numeric';
        number.ariaLabel = label;
        const updateCount = (count) => {
          if (count === (prefs.trips[id] ?? 0)) return;
          setTripCount(prefs, id, count);
          edit();
        };
        number.oninput = () => {
          if (number.validity.valid) updateCount(number.valueAsNumber || 0);
        };
        number.onchange = () => {
          const value = number.valueAsNumber;
          const count = Number.isInteger(value) ? Math.min(99, Math.max(0, value)) : (prefs.trips[id] ?? 0);
          number.value = count;
          updateCount(count);
        };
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
          btn.onclick = () => updateCount(Math.max(0, Math.min(99, (prefs.trips[id] ?? 0) + delta)));
          if (delta > 0) stepper.append(number);
          stepper.append(btn);
        }
        row.append(title, stepper);
        $('week-trips').append(row);
        inputRows.set(id, stepper);
      }
    }
    for (const [id, stepper] of inputRows) {
      const n = prefs.trips[id] ?? 0;
      const enabled = id !== 'custom' || state.includeCustom;
      if (id === 'custom') $('week-include-places').checked = enabled;
      stepper.parentElement.classList.toggle('has-trips', enabled && n > 0);
      stepper.children[0].disabled = !enabled || !n;
      stepper.children[1].disabled = !enabled;
      if (document.activeElement !== stepper.children[1]) stepper.children[1].value = n;
      stepper.children[2].disabled = !enabled || n === 99;
    }
    $('week-add-job').hidden = state.jobs.length >= 2;
    const trips = entries.reduce((sum, [id]) => sum + (active(id) ? prefs.trips[id] : 0), 0);
    $('week-editor-summary').textContent = t('Total', 'Yhteensä') + ' ' + fmt(trips);
  }
  function active(id) {
    return prefs.trips[id] > 0 && (id !== 'custom' || state.includeCustom);
  }
  function calculate(sources, revision) {
    const available = { ...names, ...Object.fromEntries(state.jobs.map((j) => [j.id, j.name])) };
    if (!state.custom.length) delete available.custom;
    editor(available);
    const chosen = Object.entries(prefs.trips).filter(([id]) => active(id) && Object.hasOwn(available, id));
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
    if (!extent || prefs.budget > extent + 1e-9) extent = Math.max(sharedAxis, naturalExtent());
    const nextSplit = [asKm(prefs.budget), asKm(extent)].join('/');
    if (splitKey !== nextSplit) {
      split = splitWeek(homes, cells.length, population, asKm(prefs.budget), asKm(extent));
      splitKey = nextSplit;
      lastChart = '';
    }
    return status;
  }

  function naturalExtent() {
    return histogramExtent(Math.max(convert(population.p95), prefs.budget, prefs.unit === 'km' ? 1 : 10));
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
    const chartKey = [summary, prefs.unit, prefs.speed, prefs.mapColours].join('|');
    if (lastChart !== chartKey) {
      lastChart = chartKey;
      const scaled = prefs.mapColours === 'histogram';
      for (const mode of ['cutoff', 'histogram'])
        $('week-colour-' + mode).setAttribute('aria-pressed', String(mode === prefs.mapColours));
      $('week-chart').classList.toggle('histogram-scale', scaled);
      $('week-map-caption').textContent = scaled
        ? t('Average weekly walk per apartment', 'Keskimääräinen kävely viikossa asuntoa kohden')
        : t('Share of apartments within budget', 'Viikkorajan sisään jäävien asuntojen osuus');
      $('week-map-low').textContent = scaled ? '0' : '0 %';
      $('week-map-high').textContent = scaled ? '>' + tick(extent) + ' ' + prefs.unit : '100 %';
      $('week-map-key').querySelector('i').style.background = scaled ? histogramRamp : '';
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
        const blue = ((prefs.budget * regularBins) / extent - i) * 100;
        fill.style.height = (100 * counts[i]) / ceiling + '%';
        if (scaled) fill.style.background = histogramColours[i];
        else if (blue <= 0) fill.style.background = overColour;
        else if (blue >= 100) fill.style.background = withinColour;
        else fill.style.background = `linear-gradient(to right, ${withinColour} ${blue}%, ${overColour} ${blue}%)`;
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
    const scaled = prefs.mapColours === 'histogram';
    const extentKm = asKm(extent);
    const cutoffKm = asKm(prefs.budget);
    return {
      colourScale: visits.length && !status ? {
        colour(value) {
          if (!Number.isFinite(value)) return unknownColour;
          return scaled ? histogramColours[histogramBin(value, extentKm)] : palette[Math.round(value * 100)];
        }
      } : null,
      individualPercentiles: false,
      homeResult(i) {
        const distance = population.distances[i];
        if (scaled || !Number.isFinite(distance)) return distance;
        return Number(distance <= cutoffKm + 1e-10);
      },
      cellResult: (i) => scaled ? split.meanKm[i] : split.within[i] / split.measured[i],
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
    if (prefs.mapColours === 'histogram')
      return format(convert(split.meanKm[i]), prefs.unit) + ' · ' + t('average weekly walk', 'keskimääräinen viikkokävely');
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
    edit();
    requestAnimationFrame(() => inputRows.get(id)?.querySelector('button:last-child')?.focus());
  }
  return { render, prefs, includeWorkplace, get sharedAxis() { return population && extent > naturalExtent() ? extent : 0; } };
}
