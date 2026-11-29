import { locale, t } from '../atlas/i18n.js';
import { normalizedShares } from './access-score.js';
import { walkCredit } from '../atlas/service-score.js';
import { $, reading, rowInto, tableHeader } from './controls.js';

const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const number = (value) => Number.isFinite(value) ? decimal.format(value) : '—';

function comparisonText(score, scale) {
  if (!Number.isFinite(score) || scale.mode !== 'relative') return '';
  const comparison = number(scale.comparison(score));
  if (scale.rule !== 'smooth') {
    return ' ' + t('Comparison score (rank among scored buildings, ties averaged)', 'Vertailupisteet (sijoitus rakennusten joukossa, tasapisteissä sijojen keskikohta)') + ' ' + comparison + '/100.';
  }
  const anchor = number(scale.anchor);
  const calculation = score <= scale.anchor
    ? '50 × ' + number(score) + ' ÷ ' + anchor
    : '50 + 50 × (' + number(score) + ' − ' + anchor + ') ÷ (100 − ' + anchor + ')';
  return ' ' + t('The reference midpoint', 'Vertailuasteikon keskikohta') + ' (' + anchor + '/100) ' +
    t('gives 50 comparison points.', 'vastaa 50 vertailupistettä.') + ' ' + calculation + ' ≈ ' + comparison + '/100.';
}

export function showCalculation(items, state, score, scale) {
  $('calculation').hidden = !items.length;
  if (!items.length) return;
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  const shares = normalizedShares(items.map(item => item.weight));
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const ruleText = {
    smooth: t('Each target distance walked halves the distance points.', 'Etäisyyspisteet puolittuvat jokaista kuljettua tavoitematkaa kohti.'),
    decay: t('Distance points fall linearly from 100 to zero at the limit.', 'Etäisyyspisteet laskevat tasaisesti sadasta nollaan matkarajalla.'),
    threshold: t('A walk within the limit earns 100 distance points. A longer walk earns zero.', 'Matkarajan sisällä saa 100 etäisyyspistettä. Pidempi matka antaa nolla pistettä.')
  };
  $('calc-rule').textContent = ruleText[state.rule] + ' ' + t('Local destinations', 'Lähikohteet') + ' ' + state.limit + ' m' +
    (state.jobs.length ? ' · ' + t('workplaces', 'työpaikat') + ' ' + state.workLimit + ' m' : '') + '. ' +
    t('Points added = distance points × importance ÷ total importance.', 'Osuus tuloksesta = etäisyyspisteet × tärkeys ÷ tärkeyslukujen summa.');
  tableHeader('calc-head', [t('Destination', 'Kohde'), t('Walk', 'Matka'), t('Distance points', 'Etäisyyspisteet'), t('Share of total', 'Osuus painotuksesta'), t('Importance', 'Tärkeys'), t('Points added', 'Osuus pisteinä')]);
  const body = $('calc-rows');
  body.replaceChildren();
  for (const [i, item] of items.entries()) {
    const limit = item.workplace ? state.workLimit : state.limit;
    const points = 100 * walkCredit(item.distance, limit * 1000, state.rule);
    rowInto(body, [item.title, item.pending ? t('Calculating…', 'Lasketaan…') : reading(item.distance >= 0 ? item.distance : null),
      number(item.pending ? NaN : points), shares ? percent.format(shares[i]) : '—', number(item.weight), number(Number.isFinite(score) && shares ? points * shares[i] : NaN)]);
  }
  $('calc-total').textContent = t('Total importance', 'Tärkeyslukujen summa') + ' ' + number(total) + ' · ' +
    t('Walking access', 'Saavutettavuus') + ' ' + number(score) + '/100. ' +
    (total === 0 ? t('Give at least one destination a positive importance.', 'Valitse ainakin yhdelle kohteelle tärkeys 1–5.')
      : !Number.isFinite(score) ? t('A score is unavailable for this selection.', 'Tälle valinnalle ei ole pistearviota.')
      : t('The total uses unrounded values.', 'Summa lasketaan pyöristämättömistä arvoista.')) + comparisonText(score, scale);
}

export function showCellCalculation(cell, homes, statistics, scale) {
  $('cell-calculation').hidden = !cell;
  if (!cell) return;
  let units = 0;
  tableHeader('cell-head', [t('Building ID', 'Rakennustunnus'), t('Apartments', 'Asuntoja'), t('Walking access', 'Saavutettavuus')]);
  const body = $('cell-rows');
  body.replaceChildren();
  for (const i of cell.indices) {
    const value = statistics.scores[i];
    if (Number.isFinite(value)) units += homes[i].units;
    rowInto(body, [homes[i].id, String(homes[i].units), number(value)]);
  }
  const value = statistics.cellScores[homes[cell.indices[0]].cell];
  $('cell-total').textContent = t('Multiply each building’s access score by its apartment count. Add these products and divide by the number of scored apartments.', 'Kerro kunkin rakennuksen saavutettavuuspisteet sen asuntomäärällä. Laske tulot yhteen ja jaa summa pisteytettyjen asuntojen määrällä.') +
    ' ' + t('Scored apartments', 'Pisteytettyjä asuntoja') + ' ' + units + ' / ' + cell.units +
    ' · ' + t('Cell access', 'Ruudun saavutettavuus') + ' ' +
    (units ? number(value * units) + ' ÷ ' + number(units) + ' ≈ ' : '') + number(value) + '/100.' + comparisonText(value, scale);
}
