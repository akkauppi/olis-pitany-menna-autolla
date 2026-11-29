import { t } from '../atlas/i18n.js';
import { $, fmt, options } from './controls.js';

export const reachedColour = '#bc471e';
export const displayScore = (value) =>
  !Number.isFinite(value) ? '—' : value > 0 && value < 1 ? '<1' : fmt(Math.round(value));

export function scoreReading(scale, raw, city) {
  const relativeLabel = city ? t('Espoo comparison', 'Espoo-vertailu') : t('Area comparison', 'Aluevertailu');
  const absoluteLabel = t('Walking access', 'Saavutettavuus');
  const absolute = displayScore(raw) + ' / 100';
  const relative = displayScore(scale.comparison(raw)) + ' / 100';
  const normalized = scale.mode === 'relative';
  const primaryLabel = normalized ? relativeLabel : absoluteLabel;
  const primaryValue = normalized ? relative : absolute;
  return {
    primaryLabel,
    primaryValue,
    primary: primaryLabel + ' · ' + primaryValue,
    secondary: normalized ? absoluteLabel + ' · ' + absolute : relativeLabel + ' · ' + relative
  };
}

export function showRating(rating) {
  const value = document.createElement('strong');
  value.textContent = rating.primaryValue;
  const separator = document.createElement('span');
  separator.className = 'rating-separator';
  separator.textContent = ' · ';
  $('summary-score').replaceChildren(rating.primaryLabel, ...(rating.primaryValue ? [separator, value] : []));
}

function interval(band, last, relative, counts) {
  const { lower, upper } = band;
  if (relative && last) {
    if (lower === 0) return '>0';
    return fmt(Math.floor(lower) + 1) + '+';
  }
  if (upper === 0.5) return '<1';
  if (lower === 0 && !counts) return '≤' + fmt(upper);
  const first = Math.floor(lower) + 1;
  return first === upper ? fmt(upper) : fmt(first) + '–' + fmt(upper);
}

export function colourKey(state, save, render, city) {
  const select = $('colour-mode'),
    label = $('colour-label'),
    key = $('colour-key');
  label.textContent = t('Score scale', 'Pisteasteikko');
  key.setAttribute('role', 'list');
  options(
    select,
    [
      [
        'relative',
        city ? t('Relative to Espoo', 'Suhteessa Espooseen') : t('Relative to study', 'Suhteessa alueeseen')
      ],
      ['fixed', t('Walking access', 'Saavutettavuus')]
    ],
    state.colourMode
  );
  select.onchange = () => {
    state.colourMode = select.value;
    save();
    render();
  };
  $('reach-key-title').textContent = t('Apartments in reach', 'Asuntoja kävelyetäisyydellä');
  function swatch(colour, caption, title) {
    const span = document.createElement('span'),
      chip = document.createElement('i');
    span.className = 'swatch';
    span.style.setProperty('--swatch', colour);
    span.title = title;
    span.setAttribute('role', 'listitem');
    span.setAttribute('aria-label', caption + ', ' + title);
    chip.setAttribute('aria-hidden', 'true');
    span.append(chip, caption);
    return span;
  }
  return (scale, sites = false) => {
    const relative = scale.mode === 'relative';
    label.hidden = select.hidden = sites;
    $('reach-key-title').hidden = !sites;
    const unit = sites ? t('locations', 'kohdetta') : t('buildings', 'rakennusta');
    const item = (band, caption) => swatch(band.colour, caption, fmt(band.count) + ' ' + unit);
    const items = [
      item(scale.zero, '0'),
      ...scale.bands.map((b, i) => item(b, interval(b, i === scale.bands.length - 1, relative, sites))),
      item(scale.missing, sites ? t('Unknown', 'Ei tietoa') : t('Unscored', 'Ei arviota'))
    ];
    key.replaceChildren(...items);
    key.setAttribute(
      'aria-label',
      sites
        ? t('Apartment catchment colour key', 'Asuntomäärien väriselite')
        : t('Walkability score colour key', 'Kävelypisteiden väriselite')
    );
    $('legend-details').hidden = sites;
    $('legend-title').textContent = t('How to read the scale', 'Miten asteikkoa luetaan?');
    if (sites) {
      $('map-legend').textContent = t(
        'Marker colours compare apartment counts across the selected category. Rust marks homes within reach of the selected site.',
        'Pistevärit vertaavat valitun kohdelajin tavoittamia asuntomääriä. Ruosteenväriset kodit ovat kävelyetäisyydellä valitusta kohteesta.'
      );
    } else {
      let basis;
      if (!relative) {
        basis = t(
          'Fixed bands show the same access ranges across profiles and areas.',
          'Mitä tummempi väri, sitä lähempänä tärkeät kohteet ovat kävellen. Asteikko on sama koko kartalla.'
        );
      } else if (scale.rule === 'smooth') {
        basis = city
          ? t(
              'Darker colours mean better walking access compared with other homes in Espoo.',
              'Tummempi väri kertoo paremmista kävelyetäisyyksistä sinulle tärkeisiin kohteisiin suhteessa muihin Espoon koteihin.'
            )
          : t(
              'Scores compare walks with typical access in this study.',
              'Pisteet vertaavat kävelymatkoja tutkimusalueen tyypilliseen saavutettavuuteen.'
            );
      } else {
        basis = city
          ? t(
              'Colours show percentile ranks across Espoo.',
              'Värit näyttävät sijoituksen Espoon pistejakaumassa.'
            )
          : t(
              'Colours show percentile ranks in this study.',
              'Värit näyttävät sijoituksen tutkimusalueen pistejakaumassa.'
            );
      }
      $('map-legend').textContent = basis;
      const explanation = [];
      if (scale.rule === 'smooth') {
        explanation.push(t('A walk at your target distance earns half credit.', 'Tavoitematkalla saa puolet pisteistä.'));
        if (relative) explanation.push(t('50 marks the comparison midpoint, based on the median scored building.',
          '50 on vertailuasteikon keskikohta, joka perustuu pisteytettyjen rakennusten mediaaniin.'));
      }
      if (city) explanation.push(t('Each grid cell shows the average access score weighted by apartment count.',
        'Ruudun väri kertoo rakennusten keskimääräisen saavutettavuuden asuntomäärillä painotettuna.'));
      $('legend-note').textContent = explanation.join(' ');
      $('legend-details').hidden = !explanation.length;
    }
  };
}
