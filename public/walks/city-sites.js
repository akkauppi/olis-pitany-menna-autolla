import { coverageNote, recreationLabels, shoreActivities, shoreActivityLabel } from './recreation.js';
import { t } from '../atlas/i18n.js';
import { serviceGroups, groupStations } from '../atlas/service-catalogue.js';
import { makeColourScale } from './colour-scale.js';
import { cityCatchments } from '../atlas/workplaces.js';
import { geekMode, $, fmt, labels, options, tableHeader, rowInto, destinationName, readingLink } from './controls.js';

// Catchments share the worker's compact origin index. A newer request supersedes an old result.
export function citySites(homes, osm, state, save, changed, focus, changeShoreActivity, sharedSite) {
  const selection = new Set(state.portfolio);
  let sites = [],
    byId = new Map(),
    chosen = sharedSite?.id ?? null,
    answer = null,
    revision = 0,
    request = '',
    error = '',
    pending = false,
    move = null,
    placing = false;
  const name = destinationName;
  const count = (n) => (n == null || n < 0 ? '—' : fmt(n));
  const search = document.createElement('input');
  search.type = 'search';
  search.id = 'site-search';
  search.value = sharedSite?.search ?? '';
  const searchLabel = document.createElement('label');
  searchLabel.htmlFor = search.id;
  searchLabel.textContent = t('Find a location', 'Hae kohdetta');
  const activityLabel = document.createElement('label'), activity = document.createElement('select');
  activity.id = 'site-shore-activity';
  activityLabel.append(shoreActivityLabel, activity);
  options(activity, shoreActivities, state.shoreActivity);
  activity.onchange = () => changeShoreActivity(activity.value);
  const note = document.createElement('p');
  note.className = 'explain';
  note.textContent = coverageNote;
  $('site-search-box').append(searchLabel, search, $('category-label'), $('business-category'), activityLabel, note);
  options(
    $('business-category'),
    [
      ['all', t('All destinations', 'Kaikki kohteet')],
      ...Object.entries({ ...labels, ...recreationLabels })
    ],
    state.filter
  );
  function rebuild() {
    sites = [...groupStations(osm, selection), ...state.custom];
    byId = new Map(sites.map((s, i) => [s.id, i]));
    for (const id of selection) if (!byId.has(id)) selection.delete(id);
    state.portfolio = [...selection];
    revision++;
    request = '';
    answer = null;
    save();
  }
  rebuild();
  const isShore = () => state.filter === 'sea' || state.filter === 'lake';
  function matchesCategory(site) {
    return (state.filter === 'all' || serviceGroups(site).includes(state.filter)) &&
      (!isShore() || state.shoreActivity === 'any' || site.shoreActivity === state.shoreActivity);
  }
  function ranked() {
    const term = search.value.trim().toLocaleLowerCase();
    return sites
      .map((s, i) => ({ s, i }))
      .filter(
        ({ s }) =>
          matchesCategory(s) &&
          (!term || name(s).toLocaleLowerCase().includes(term))
      )
      .sort(
        (a, b) =>
          (answer?.counts[b.i] ?? -1) - (answer?.counts[a.i] ?? -1) || name(a.s).localeCompare(name(b.s))
      );
  }
  function calculate() {
    const key = JSON.stringify([revision, state.limit, [...selection], chosen]);
    if (key === request) return;
    request = key;
    pending = true;
    error = '';
    answer = null;
    cityCatchments(homes, sites, state.limit, [...selection], chosen)
      .then((r) => {
        if (key !== request) return;
        answer = r;
        pending = false;
        changed();
      })
      .catch(() => {
        if (key === request) {
          pending = false;
          error = t('Could not calculate catchments.', 'Saavutettavuutta ei voitu laskea.');
          changed();
        }
      });
  }
  function choose(id, centre = false) {
    chosen = id;
    if (centre && byId.has(id)) focus(sites[byId.get(id)].point, 1700);
    changed();
  }
  $('business-category').onchange = () => {
    state.filter = $('business-category').value;
    chosen = null;
    save();
    changed();
  };
  search.oninput = () => {
    chosen = null;
    changed();
  };
  $('site-list').onchange = () => choose($('site-list').value, true);
  $('toggle-site').onclick = () => {
    if (!chosen) return;
    if (selection.has(chosen)) selection.delete(chosen);
    else selection.add(chosen);
    state.portfolio = [...selection];
    save();
    changed();
  };
  $('drop-site').onclick = () => {
    placing = !placing;
    move = null;
    changed();
  };
  function pick(hit) {
    if (placing) {
      if (move) {
        state.custom = state.custom.map((s) =>
          s.id === move ? { ...s, point: hit.point, name: $('site-name').value.trim() || s.name } : s
        );
      } else {
        move = 'placed-' + crypto.randomUUID();
        state.custom = [
          ...state.custom,
          {
            id: move,
            point: hit.point,
            category: 'custom',
            name:
              $('site-name').value.trim() ||
              t('Proposed site', 'Ehdotettu kohde') + ' ' + (state.custom.length + 1)
          }
        ];
      }
      chosen = move;
      move = null;
      placing = false;
      state.filter = 'custom';
      search.value = '';
      rebuild();
      changed();
      return;
    }
    if (hit.siteId) choose(hit.siteId);
  }
  let scaleCounts, scaleFilter, colourScale;
  function render() {
    calculate();
    const rows = ranked();
    if (chosen && !rows.some(({ s }) => s.id === chosen)) {
      chosen = null;
      changed();
    }
    const i = byId.get(chosen),
      selected = sites[i];
    $('business-category').value = state.filter;
    activityLabel.hidden = !isShore();
    activity.value = state.shoreActivity;
    note.hidden = !Object.hasOwn(recreationLabels, state.filter);
    const first = rows.slice(0, 120);
    if (selected && !first.some((v) => v.i === i)) first.push({ s: selected, i });
    options(
      $('site-list'),
      [
        ['', t('Select a location', 'Valitse kohde')],
        ...first.map(({ s, i }) => [s.id, name(s) + ' · ' + count(answer?.counts[i])])
      ],
      chosen || ''
    );
    $('map-title').textContent = t('Apartments within reach', 'Asunnot kävelyetäisyydellä');
    readingLink(rows.length ? 'site-reading' : null);
    $('summary-score').textContent = selected
      ? name(selected) + ' · ' + count(answer?.counts[i])
      : fmt(rows.length) + ' ' + t('locations', 'kohdetta');
    $('site-detail').textContent = pending
      ? t('Calculating walking catchments…', 'Lasketaan kävelyetäisyyksiä…')
      : error ||
        (selected
          ? count(answer?.counts[i]) +
            ' ' +
            t('apartments in reach', 'asuntoa kävelyetäisyydellä') +
            ' · ' +
            count(answer?.additional[i]) +
            ' ' +
            (selection.has(chosen)
              ? t('unique to this site', 'vain tämän kohteen piirissä')
              : t('additional apartments', 'lisäasuntoa'))
          : t('Choose a marker or a location in the ranking.', 'Valitse karttapiste tai kohde listalta.'));
    $('toggle-site').disabled = !selected;
    $('toggle-site').textContent = selection.has(chosen)
      ? t('Remove from set', 'Poista joukosta')
      : t('Add to comparison set', 'Lisää vertailujoukkoon');
    $('drop-site').setAttribute('aria-pressed', String(placing));
    $('portfolio').replaceChildren(
      document.createTextNode(
        t('Selected set', 'Valittu joukko') +
          ' · ' +
          selection.size +
          ' · ' +
          count(answer?.union) +
          ' ' +
          t('apartments covered', 'saavutettavaa asuntoa')
      )
    );
    function action(label, callback) {
      const b = document.createElement('button');
      b.className = 'textlink';
      b.textContent = label;
      b.onclick = callback;
      $('portfolio').append(document.createElement('br'), b);
    }
    if (error)
      action(t('Retry', 'Yritä uudelleen'), () => {
        request = '';
        changed();
      });
    if (selected?.category === 'custom' && !osm.some((s) => s.id === chosen)) {
      action(t('Move or rename this point', 'Siirrä tai nimeä piste'), () => {
        placing = true;
        move = chosen;
        $('site-name').value = selected.name;
        changed();
      });
      action(t('Delete this point', 'Poista piste'), () => {
        state.custom = state.custom.filter((v) => v.id !== chosen);
        chosen = null;
        move = null;
        placing = false;
        rebuild();
        changed();
      });
    }
    if (state.custom.length) {
      const label = document.createElement('label'),
        check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = state.includeCustom;
      check.onchange = () => {
        state.includeCustom = check.checked;
        save();
        changed();
      };
      label.append(
        check,
        ' ' + (geekMode ? t('Include placed sites in residential scores', 'Käytä lisättyjä kohteita asumisen pisteissä') : t('Use these places in My week','Käytä näitä kohteita omassa viikossa'))
      );
      $('portfolio').append(document.createElement('br'), label);
    }
    $('rank-meta').textContent = fmt(rows.length) + ' ' + t('locations', 'kohdetta');
    $('rank-description').textContent = rows.length > 120
      ? t('Showing the first 120 results. Narrow the list by name or type.', 'Listassa näkyy 120 ensimmäistä kohdetta. Rajaa tuloksia nimellä tai kohdetyypillä.')
      : rows.length ? '' : t('No matching places. Change the search or filters.', 'Kohteita ei löytynyt. Vaihda hakusanaa tai rajausta.');
    tableHeader('rank-head', [
      t('Location', 'Kohde'),
      t('Type', 'Tyyppi'),
      t('Apartments', 'Asunnot'),
      t('Additional / unique', 'Lisäasunnot / omat')
    ]);
    $('rank-rows').replaceChildren();
    for (const { s, i } of rows.slice(0, 120)) {
      const b = document.createElement('button');
      b.textContent = name(s);
      b.onclick = () => choose(s.id, true);
      rowInto($('rank-rows'), [
        b,
        serviceGroups(s).map((group) => (labels[group] ?? recreationLabels[group])).join(' / '),
        count(answer?.counts[i]),
        count(answer?.additional[i])
      ]);
    }
    // Searching a place name must preserve its colour within the selected category.
    const categoryKey = isShore() ? state.filter + '/' + state.shoreActivity : state.filter;
    if (!colourScale || scaleCounts !== answer?.counts || scaleFilter !== categoryKey) {
      scaleCounts = answer?.counts;
      scaleFilter = categoryKey;
      const counts = sites.flatMap((site, i) =>
        matchesCategory(site) ? [scaleCounts?.[i] ?? null] : []);
      colourScale = makeColourScale(counts, 'relative', 'count');
    }
    $('map-hint').textContent = placing
      ? t('Click the map to place this site.', 'Sijoita kohde napsauttamalla karttaa.')
      : '';
    const shoreSections = rows.filter(({ s }) => s.shoreSections && (isShore() || s.id === chosen))
      .flatMap(({ s }) => s.shoreSections);
    if (shoreSections.length && !placing) $('map-hint').textContent = t('Dashes show eligible shore paths.', 'Katkoviiva näyttää rantaa seuraavat polut.');
    return {
      colourScale, shoreSections,
      locations: rows.flatMap(({ s, i }) => (s.recreationCategories ? [s.point] : s.accessPoints ?? [s.point]).map((point) => ({
        id: s.id, point, coverage: answer?.counts[i] ?? null, focused: s.id === chosen
      }))),
      selectedPoint: selected?.point,
      reachable: answer?.reachable ? new Set(answer.reachable) : null,
      drop: placing
    };
  }
  return {
    render,
    pick,
    get sharedView() { return { id: chosen, search: search.value }; },
    get placing() {
      return placing;
    },
    cancel() {
      placing = false;
      move = null;
    },
    get selection() {
      return [...selection];
    },
    async export() {
      const locations = sites.slice(), portfolio = [...selection];
      const r = await cityCatchments(homes, locations, state.limit, portfolio, chosen);
      return {
        combined: { buildingUnits: r.union },
        portfolio,
        locations: locations.map((s, i) => ({
          ...s,
          buildingUnits: r.counts[i],
          additionalOrUniqueUnits: r.additional[i]
        }))
      };
    }
  };
}
