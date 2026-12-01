import { t } from '../atlas/i18n.js';
import { $, reading } from './controls.js';

const colours = {
  recreation: '#08788A',
  sea: '#006b83',
  lake: '#4351a1',
  park: '#4f7625',
  grocery: '#176945',
  pharmacy: '#A04775',
  library: '#246787',
  primary: '#A04E20',
  lowerSecondary: '#865900',
  upperSecondary: '#763992',
  kindergarten: '#6650A1',
  bus: '#49610E',
  rail: '#31387F',
  custom: '#166F70',
  work1: '#9B3739',
  work2: '#44539A'
};
export const routeStyle = (key, title, distanceMm) => ({
  key,
  color: colours[key],
  label: title + ' · ' + reading(distanceMm)
});

export function routeOverlay(paint, frame, initialFilter = null) {
  let currentKey = null,
    currentOrigin = null,
    paths = [],
    filter = null;
  const choices = $('route-choices'),
    fit = $('fit-routes'),
    panel = $('route-controls');
  const extentPoints = route => route.terminalPoint ? [...route.points, route.terminalPoint] : route.points;
  const visible = () => (filter ? paths.filter((p) => p.key === filter) : paths);
  fit.textContent = t('Fit routes', 'Näytä reitit kokonaan');
  fit.onclick = () => frame(visible().flatMap(extentPoints));
  function buttons() {
    choices.replaceChildren();
    for (const route of paths) {
      const button = document.createElement('button');
      button.className = 'route-choice';
      button.style.setProperty('--route-colour', route.color);
      button.textContent = route.label;
      button.setAttribute('aria-pressed', String(filter === route.key));
      button.title = t(
        'Show this route. Select again for all routes.',
        'Näytä tämä reitti. Valitse uudelleen näyttääksesi kaikki.'
      );
      button.onclick = () => {
        initialFilter = null;
        filter = filter === route.key ? null : route.key;
        for (const choice of choices.children)
          choice.setAttribute('aria-pressed', String(filter !== null && choice === button));
        paint();
      };
      choices.append(button);
    }
    fit.hidden = !paths.length;
  }
  function set(key, resolve, fitOnLoad = false, origin = key) {
    if (key === currentKey) return;
    currentKey = key;
    paths = [];
    if (origin !== currentOrigin) {
      if (currentOrigin) initialFilter = null;
      currentOrigin = origin;
      filter = null;
    }
    buttons();
    panel.hidden = !key;
    if (!key) {
      $('route-status').textContent = '';
      return;
    }
    $('route-status').textContent = t('Tracing walking routes…', 'Piirretään kävelyreittejä…');
    Promise.resolve()
      .then(resolve)
      .then((all) => {
        if (key !== currentKey) return;
        paths = all.filter((p) => p.points?.length >= 2 && Number.isFinite(p.distanceMm));
        if (initialFilter && paths.some(p => p.key === initialFilter)) {
          filter = initialFilter;
          initialFilter = null;
        }
        if (!paths.some(p => p.key === filter)) filter = null;
        $('route-status').textContent = paths.length
          ? ''
          : t('No mapped route from this point.', 'Tästä pisteestä ei löydy kävelyreittiä.');
        buttons();
        if (fitOnLoad && paths.length) frame(paths.flatMap(extentPoints));
        paint();
      })
      .catch(() => {
        if (key !== currentKey) return;
        $('route-status').textContent = t('Routes could not be drawn.', 'Kävelyreittejä ei voitu piirtää.');
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = t('Retry', 'Yritä uudelleen');
        retry.onclick = () => {
          currentKey = null;
          set(key, resolve, fitOnLoad, origin);
        };
        choices.replaceChildren(retry);
      });
  }
  return { set, visible, get filter() { return filter; } };
}

export function routeCategory(id, title) {
  const span = document.createElement('span');
  span.textContent = title;
  span.className = 'route-category';
  span.style.setProperty('--route-colour', routeStyle(id, title, 0).color);
  return span;
}
