import { locale, t } from '../atlas/i18n.js';
import { $, fmt, labels, options, reading, rowInto, tableHeader } from './controls.js';

const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const pct = new Intl.NumberFormat(locale, {style: 'percent',maximumFractionDigits: 1});
export const points = n => Number.isFinite(n) ? decimal.format(n) : '—';
const range = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? points(a)+'–'+points(b) : '—';
const fixedLabel = t('Mapped walking access','Kartoitettujen reittien pisteet');
const evidenceLabel = t('Supported range','Mahdollinen pisteväli');
const percentileLabel = t('Espoo percentile¹','Espoon prosenttipiste¹');
const paint = ['#58b8a5', '#20959a', '#267598', '#404e89', '#2f2258'];
const ambiguous = '#b09b71', missing = '#adb4ba', busy = '#d6cbea';
const fixedBand = value => Math.max(0, Math.min(4, Math.ceil(value/20)-1));

export function statusText(result) {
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
  if (mode === 'fixed' && Number.isFinite(recordedValue(result))) return paint[fixedBand(recordedValue(result))];
  if (!Number.isFinite(result.lower)) return missing;
  return result.lower === result.upper ? paint[fixedBand(result.lower)] : ambiguous;
}

export function setupAccessKey(state, save, render) {
  options($('colour-mode'), [['fixed',fixedLabel], ['evidence',evidenceLabel], ['relative',percentileLabel.replace('¹','')]],state.colourMode);
  $('colour-mode').onchange = () => { state.colourMode = $('colour-mode').value; save(); render(); };
  return reference => {
    const mode = state.colourMode;
    $('colour-label').hidden = $('colour-mode').hidden = false;
    $('reach-key-title').hidden = true;
    const key = $('colour-key');
    const entries = paint.map((colour,i) => [colour, i === 0 ? '0–20' : '>'+20*i+'–'+20*(i+1)]);
    entries.push([ambiguous,t('Range','Pisteväli')],[missing,t('Unavailable','Ei arviota')],[busy,t('Calculating','Lasketaan')]);
    key.replaceChildren(...entries.map(([colour,caption])=>{
      const el = document.createElement('span'), chip = document.createElement('i');
      el.setAttribute('role','listitem'); el.className='swatch'; el.style.setProperty('--swatch',colour);
      chip.ariaHidden = 'true'; el.append(chip,caption); return el;
    }));
    $('map-legend').textContent = mode === 'relative'
      ? t('Buildings ranked by mapped routes. Apartments with all selected walks','Rakennusten sijoitus kartoitettujen reittien perusteella. Asunnot, joille kaikki valitut reitit löytyivät') +
        (reference.calculating ? ' · '+statusText({status:'pending'}) : ' '+fmt(reference.apartments)+' / '+fmt(reference.totalApartments)+'.')
      : mode === 'evidence' ? t('Ochre marks an interval. Select a home or cell to see its limits.','Okranvärisellä kohteella on pisteväli. Valitse koti tai ruutu nähdäksesi rajat.')
      : t('Colours show measured walks to mapped destinations. Ochre marks incomplete route coverage.','Värit kuvaavat kävelymatkoja kartoitettuihin kohteisiin. Okra merkitsee puutteellista reittitietoa.');
    $('legend-details').hidden = false;
    $('legend-note').textContent = mode === 'relative'
      ? t('Each registered apartment has equal weight. Tied scores share a position. Changing the selected activities can change the comparison population. Pins use the same reference.','Jokainen rekisteröity asunto painaa yhtä paljon. Tasapisteet jakavat sijan. Kohdevalinnat voivat muuttaa vertailujoukkoa. Testipisteet käyttävät samaa vertailujoukkoa.')
      : t('Grid cells average building results by apartment count. Missing destinations can widen the range. The same numerical bands apply across Espoo.','Ruuduissa rakennusten tulokset painotetaan asuntomäärillä. Puuttuvat kohteet voivat leventää pisteväliä. Kaikkialla Espoossa käytetään samoja pisterajoja.');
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
  $('calc-total').textContent = fixedLabel+' '+points(result.recordedCandidateScore)+' / 100 · '+evidenceLabel+' '+range(result.lower,result.upper)+
    ' · '+t('Share with measured routes','Mitattujen reittien paino-osuus')+' '+pct.format(result.routedWeightShare ?? 0)+
    (result.status==='invalid' || result.status==='pending' || result.status==='unavailable' ? ' · '+statusText(result) : '');
}
export function populationText(a) {
  if (a.status==='pending') return statusText(a)+' · '+fmt(a.apartments)+' '+t('registered apartments','rekisteröityä asuntoa');
  return evidenceLabel+' '+range(a.lower,a.upper)+' / 100 · '+fmt(a.apartments)+' '+t('registered apartments','rekisteröityä asuntoa')+
    ' · '+t('Mean for complete routes','Kaikkien reittien keskiarvo')+' '+points(a.recordedCandidateMean)+
    ' ('+fmt(a.includedApartments)+' '+t('included','mukana')+', '+fmt(a.excludedApartments)+' '+t('excluded','ulkopuolella')+').';
}
export function evidenceCell(cell, homes, stats) {
  $('cell-calculation').hidden = !cell;
  if (!cell) return;
  tableHeader('cell-head',[t('Building','Rakennus'),t('Apartments','Asuntoja'),fixedLabel,evidenceLabel]);
  const body = $('cell-rows'); body.replaceChildren();
  for (const i of cell.indices) {
    const r = stats.rows[i].result;
    rowInto(body,[homes[i].id,fmt(homes[i].units),points(r.recordedCandidateScore),range(r.lower,r.upper)]);
  }
  $('cell-total').textContent = populationText(stats.cells[homes[cell.indices[0]].cell]);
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
