import { locale, t } from '../atlas/i18n.js';
import { $, fmt, labels, options, reading, rowInto, tableHeader } from './controls.js';

const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const pct = new Intl.NumberFormat(locale, {style: 'percent',maximumFractionDigits: 1});
export const points = n => Number.isFinite(n) ? decimal.format(n) : '—';
const range = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? points(a)+'–'+points(b) : '—';
const fixedLabel = t('Mapped walking access','Kartoitettujen reittien pisteet');
const evidenceLabel = t('Possible score range','Mahdollinen pisteväli');
const percentileLabel = t('Espoo percentile¹','Espoon prosenttipiste¹');
const paint = ['#58b8a5', '#20959a', '#267598', '#404e89', '#2f2258'];
const ambiguous = '#b09b71', missing = '#adb4ba', busy = '#d6cbea';
const uncertaintyLabel = t('Score uncertainty', 'Pisteiden epävarmuus');
const widthBands = [
  [0, '#e1ece8', '0'], [20, '#f4dfaa', '>0–20'], [50, '#e4b46d', '>20–50'],
  [80, '#ba7945', '>50–80'], [100, '#7e4432', '>80–100']
];
const fixedBand = value => Math.max(0, Math.min(4, Math.ceil(value/20)-1));

export function statusText(result) {
  if (result?.reason === 'no_active_weights') return t('Set at least one importance above zero to see a score.', 'Saat pisteet, kun asetat vähintään yhden kohteen tärkeydeksi yli nollan.');
  if (result?.status === 'pending') return t('Calculating walks…','Lasketaan kävelyreittejä…');
  if (result?.reason === 'empty_personal_destinations') return t('Include a personal destination or set its importance to zero.','Lisää oma kohde tai aseta sen tärkeydeksi nolla.');
  if (result?.reason === 'invalid_group_weights') return t('Give at least one school stage a share or set school importance to zero.','Anna osuus vähintään yhdelle kouluasteelle tai aseta koulujen tärkeydeksi nolla.');
  if (result?.status === 'invalid') return t('Check the weights and target distances.','Tarkista tärkeydet ja tavoitematkat.');
  if (result?.reason === 'origin_unresolved') return t('No walking-network origin','Lähtöpiste puuttuu kävelyverkosta');
  if (result?.status === 'unavailable') return t('Routing unavailable','Reititys ei onnistunut');
  return t('Required walk missing','Kävelyreitti puuttuu');
}
function recordedValue(r) {
  if (!r) return null;
  if (Object.hasOwn(r, 'recordedCandidateScore')) return r.recordedCandidateScore;
  return r.includedApartments === r.apartments ? r.recordedCandidateMean : null;
}
export function accessRating(result, reference, mode) {
  if (result?.status === 'invalid') {
    const label = t('Scoring off', 'Pisteytys pois käytöstä');
    return { primaryLabel: label, primaryValue: '', primary: label, secondary: statusText(result) };
  }
  const recorded = recordedValue(result);
  const label = mode === 'relative' ? percentileLabel : mode === 'evidence' || !Number.isFinite(recorded) ? evidenceLabel : fixedLabel;
  let value = mode === 'relative' ? points(reference.percentile(recorded)) :
    label === evidenceLabel ? range(result?.lower,result?.upper) : points(recorded);
  if (value !== '—' && mode !== 'relative') value += ' / 100';
  const details = [];
  if (label !== evidenceLabel && result?.lower != null) details.push(evidenceLabel + ' ' + range(result.lower,result.upper));
  if (label !== fixedLabel && Number.isFinite(recorded)) details.push(fixedLabel + ' ' + points(recorded));
  if (!Number.isFinite(recorded) && result) details.push(statusText(result));
  if (mode === 'relative' && reference.calculating) details.push(statusText({status:'pending'}));
  else if (mode === 'relative') details.push(t('¹ Compared apartments','¹ Vertailussa asuntoja')+' '+fmt(reference.apartments)+' / '+fmt(reference.totalApartments));
  return { primaryLabel: label, primaryValue: value, primary: label+' · '+value, secondary: details.join(' · ') };
}

export function mapValue(result, mode, reference) {
  if (result?.status === 'invalid' || result?.status === 'unavailable' || !result) return missing;
  if (result.status === 'pending') return busy;
  if (mode === 'relative') {
    if (reference.calculating) return busy;
    const rank = reference.percentile(recordedValue(result));
    return Number.isFinite(rank) ? paint[fixedBand(rank)] : missing;
  }
  if (mode === 'evidence') {
    if (!Number.isFinite(result.lower) || !Number.isFinite(result.upper)) return missing;
    const width = Math.max(0, Math.min(100, result.upper - result.lower));
    return widthBands.find(([limit]) => width <= limit)[1];
  }
  if (mode === 'fixed' && Number.isFinite(recordedValue(result))) return paint[fixedBand(recordedValue(result))];
  if (!Number.isFinite(result.lower)) return missing;
  return result.lower === result.upper ? paint[fixedBand(result.lower)] : ambiguous;
}

export function setupAccessKey(state, save, render) {
  options($('colour-mode'), [['fixed',fixedLabel], ['evidence',uncertaintyLabel], ['relative',percentileLabel.replace('¹','')]],state.colourMode);
  $('colour-mode').onchange = () => { state.colourMode = $('colour-mode').value; save(); render(); };
  return (reference, profile) => {
    const mode = state.colourMode;
    $('colour-label').hidden = $('colour-mode').hidden = false;
    $('colour-label').textContent = t('Map colours', 'Kartan värit');
    $('reach-key-title').hidden = true;
    const key = $('colour-key');
    key.closest('.map-key').hidden = profile.status === 'invalid';
    if (profile.status === 'invalid') {
      key.replaceChildren();
      $('map-legend').textContent = statusText(profile);
      $('legend-details').hidden = true;
      return;
    }
    $('legend-title').textContent = t('How to read the scale', 'Miten asteikkoa luetaan?');
    key.setAttribute('aria-label', mode === 'evidence' ? uncertaintyLabel : mode === 'relative' ? percentileLabel : fixedLabel);
    const entries = mode === 'evidence' ? widthBands.map(([, colour, caption]) => [colour, caption]) : paint.map((colour,i) => [colour, i === 0 ? '0–20' : '>'+20*i+'–'+20*(i+1)]);
    if (mode === 'fixed') entries.push([ambiguous,t('Range','Pisteväli')]);
    entries.push([missing,t('Unavailable','Ei arviota')],[busy,t('Calculating','Lasketaan')]);
    key.replaceChildren(...entries.map(([colour,caption])=>{
      const el = document.createElement('span'), chip = document.createElement('i');
      el.setAttribute('role','listitem'); el.className='swatch'; el.style.setProperty('--swatch',colour);
      chip.ariaHidden = 'true'; el.append(chip,caption); return el;
    }));
    $('map-legend').textContent = mode === 'relative'
      ? t('Buildings ranked by mapped routes. Apartments with all selected walks','Rakennusten sijoitus kartoitettujen reittien perusteella. Asunnot, joille kaikki valitut reitit löytyivät') +
        (reference.calculating ? ' · '+statusText({status:'pending'}) : ' '+fmt(reference.apartments)+' / '+fmt(reference.totalApartments)+'.')
      : mode === 'evidence' ? t('Darker brown means a wider possible score range. Colours show its width in points. Select a home or grid cell to see both ends.','Mitä tummempi ruskea, sitä suurempi pisteiden epävarmuus. Väri näyttää pistevälin leveyden pisteinä. Valitse koti tai karttaruutu, niin näet ala- ja ylärajan.')
      : t('Colours show measured walks to mapped destinations. Ochre marks incomplete route coverage.','Värit kuvaavat kävelymatkoja kartoitettuihin kohteisiin. Okra merkitsee puutteellista reittitietoa.');
    if (profile.categories.length === 1) {
      const activeJob = state.jobs.find(job => job.id === profile.categories[0].categoryId);
      if (activeJob) $('map-legend').textContent += ' ' + t('Only this workplace affects your score', 'Vain tämä työpaikka vaikuttaa pisteisiisi') + ' · ' + activeJob.name + '.';
    }
    $('legend-details').hidden = false;
    $('legend-note').textContent = mode === 'relative'
      ? t('Each registered apartment has equal weight. Tied scores share a position. Changing the selected activities can change the comparison population. Pins use the same reference.','Jokainen rekisteröity asunto painaa yhtä paljon. Tasapisteet jakavat sijan. Kohdevalinnat voivat muuttaa vertailujoukkoa. Testipisteet käyttävät samaa vertailujoukkoa.')
      : mode === 'evidence' ? t('The lower end uses the walks we can support. The upper end allows for missing routes or a closer destination. For example, 40–70 is a range 30 points wide. A range of 0–100 leaves the score entirely open.',
        'Alaraja perustuu aineistolla perusteltaviin kävelyreitteihin. Yläraja huomioi, että reitti voi puuttua tai lähempänä voi olla toinen kohde. Esimerkiksi 40–70 on 30 pisteen levyinen väli. Väli 0–100 jättää pistemäärän täysin avoimeksi.')
      : t('Tiles average scored homes by apartment count. Tiles with no scored homes are blank. Missing destinations can widen the range. The same numerical bands apply across Espoo.','Ruutujen keskiarvossa ovat mukana pisteytetyt kodit asuntomäärillä painotettuina. Ruutu jää tyhjäksi, jos yhdelläkään kodilla ei ole pisteitä. Puuttuvat kohteet voivat leventää pisteväliä. Kaikkialla Espoossa käytetään samoja pisterajoja.');
  };
}

export function evidenceCalculation(items, result, state) {
  $('calculation').hidden = !result;
  if (!result) return;
  $('calc-rule').textContent = t('Each contribution uses the full profile weight. An unknown walk keeps its share in the range.',
    'Jokainen pisteosuus lasketaan koko profiilin painotuksesta. Puuttuva kävelymatka säilyttää osuutensa pistevälissä.');
  tableHeader('calc-head',[t('Destination','Kohde'),t('Walk','Matka'),t('Target / limit','Tavoite / raja'),t('Share','Paino-osuus'),t('Importance','Tärkeys'),t('Contribution range','Osuus pisteinä')]);
  const body = $('calc-rows'); body.replaceChildren();
  const byKey = new Map(result.categoryContributions.map(c=>[c.categoryId,c]));
  for (const item of items) {
    const c = byKey.get(item.key);
    rowInto(body,[item.title, item.pending ? statusText({status:'pending'}) : reading(Number.isFinite(item.distance) && item.distance>=0 ? item.distance : null),
      (item.workplace ? state.workLimit : state.limit)+' m', c ? pct.format(c.normalizedWeight) : item.weight ? '—' : '0%',
      points(item.weight), c ? (c.contributionLower===c.contributionUpper ? points(c.contributionLower) : range(c.contributionLower,c.contributionUpper)) : item.weight ? '—' : '0']);
  }
  $('calc-total').textContent = result.status === 'invalid' ? statusText(result) : fixedLabel+' '+points(result.recordedCandidateScore)+' / 100 · '+evidenceLabel+' '+range(result.lower,result.upper)+
    ' · '+t('Share with measured routes','Mitattujen reittien paino-osuus')+' '+pct.format(result.routedWeightShare ?? 0)+
    (result.status==='invalid' || result.status==='pending' || result.status==='unavailable' ? ' · '+statusText(result) : '');
}
export function populationText(a) {
  if (a.status==='pending') return statusText(a)+' · '+fmt(a.apartments)+' '+t('registered apartments','rekisteröityä asuntoa');
  return evidenceLabel+' '+range(a.lower,a.upper)+' / 100 · '+fmt(a.apartments)+' '+t('registered apartments','rekisteröityä asuntoa')+
    ' · '+t('Mean for complete routes','Kaikkien reittien keskiarvo')+' '+points(a.recordedCandidateMean)+
    ' ('+fmt(a.includedApartments)+' '+t('included','mukana')+', '+fmt(a.excludedApartments)+' '+t('excluded','ulkopuolella')+').';
}
export function tileCoverage(cell) {
  if (cell.scoredHomes.status === 'pending') return statusText(cell.scoredHomes);
  return fmt(cell.scoredHomes.apartments)+' / '+fmt(cell.apartments)+' '+
    t('apartments included in the tile score', 'asuntoa mukana ruudun pisteissä');
}
export function tileText(cell) {
  const scored = cell.scoredHomes, coverage = tileCoverage(cell);
  if (scored.status === 'pending') return coverage;
  if (!scored.apartments) return t('No scored homes in this tile.', 'Ruudussa ei ole pisteytettyjä koteja.')+' '+coverage;
  return fixedLabel+' '+points(scored.recordedCandidateMean)+' / 100 · '+evidenceLabel+' '+
    range(scored.lower,scored.upper)+' · '+coverage;
}
export function evidenceCell(cell, homes, stats) {
  $('cell-calculation').hidden = !cell;
  if (!cell) return;
  tableHeader('cell-head',[t('Building','Rakennus'),t('Apartments','Asuntoja'),fixedLabel,evidenceLabel]);
  const body = $('cell-rows'); body.replaceChildren();
  for (const i of cell.indices) {
    const r = stats.rows[i].result;
    if (!homes[i].units || !Number.isFinite(r.recordedCandidateScore)) continue;
    rowInto(body,[homes[i].id,fmt(homes[i].units),points(r.recordedCandidateScore),range(r.lower,r.upper)]);
  }
  $('cell-total').textContent = tileText(stats.cells[homes[cell.indices[0]].cell]);
}

export function categoryDifference(first, second) {
  const byKey = new Map(second.categoryContributions.map(c=>[c.categoryId,c]));
  return first.categoryContributions.filter(c=>byKey.has(c.categoryId)).map(c=>({
    key:c.categoryId, difference:c.contributionLower-byKey.get(c.categoryId).contributionLower
  })).sort((a,b)=>Math.abs(b.difference)-Math.abs(a.difference) || a.key.localeCompare(b.key));
}
export function differenceText(first,second,extraLabels) {
  return categoryDifference(first,second).slice(0,3).map(({key,difference})=>
    (labels[key] ?? extraLabels[key] ?? key)+' '+(difference>0 ? '+' : '')+points(difference)).join(' · ');
}
