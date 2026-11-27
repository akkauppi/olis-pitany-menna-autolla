import { t } from '../atlas/i18n.js';
import { $, fmt } from './controls.js';
import { loadBuildingRegister } from './building-register.js';

export function buildingInspector(housing, select, changed) {
  let register,
    displayed,
    revision = 0;
  const form = $('register-search'),
    results = $('register-matches'),
    status = $('register-status');
  form.hidden = false;
  $('register-label').textContent = t('Find an address', 'Hae osoitteella');
  $('register-query').placeholder = t('e.g. Otakuja 4', 'Esim. Otakuja 4');
  $('register-find').textContent = t('Find', 'Hae');
  $('building-heading').textContent = t(
    'Building register and walking access',
    'Rakennusrekisteri ja yhteys kävelyverkkoon'
  );
  const unavailable = t('Not recorded', 'Ei rekisteritietoa');
  async function load() {
    if (register) return register;
    const data = await loadBuildingRegister();
    if (data.metadata.sourceTimestamp !== housing.sourceTimestamp)
      throw Error('Mismatched register snapshots');
    if (!register) {
      register = data;
      changed();
    }
    return register;
  }
  function recordName(b) {
    return [
      b.address || b.id,
      b.useLabel,
      b.units != null ? fmt(b.units) + ' ' + t('apartments', 'asuntoa') : null
    ]
      .filter(Boolean)
      .join(' · ');
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    const ticket = ++revision,
      query = $('register-query').value.trim();
    results.replaceChildren();
    status.textContent = t('Searching the local register…', 'Haetaan paikallisesta rekisteristä…');
    try {
      const index = register || (await load());
      if (ticket !== revision) return;
      const id = index.byId.get(query) || index.byId.get(query.toUpperCase());
      const matches = id ? [id] : index.searchAddress(query, 51);
      if (matches.length === 1) {
        status.textContent = recordName(matches[0]);
        select(matches[0]);
        return;
      }
      status.textContent = !matches.length
        ? t('No matching register record.', 'Rekisteristä ei löytynyt osumaa.')
        : matches.length > 50
          ? t(
              'Showing 50 buildings. Add a house number to narrow the search.',
              'Näytetään 50 rakennusta. Rajaa hakua talonumerolla.'
            )
          : t('Choose a building', 'Valitse rakennus') + ' (' + matches.length + ')';
      for (const b of matches.slice(0, 50)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = recordName(b) + ' · ' + b.id;
        button.onclick = () => {
          $('register-query').value = b.address || b.id;
          results.replaceChildren();
          status.textContent = recordName(b);
          select(b);
        };
        results.append(button);
      }
    } catch {
      if (ticket === revision)
        status.textContent = t(
          'Could not load the register. Try again.',
          'Rekisteriä ei voitu ladata. Yritä uudelleen.'
        );
    }
  };
  $('register-query').oninput = () => {
    revision++;
    results.replaceChildren();
    status.textContent = '';
  };

  async function show(id, home) {
    if (displayed === id) return;
    displayed = id;
    $('building-inspector').hidden = !id;
    const facts = $('building-facts'),
      note = $('building-note');
    facts.replaceChildren();
    note.textContent = '';
    if (!id) return;
    try {
      const index = register || (await load());
      if (id !== displayed) return;
      const b = index.byId.get(id);
      if (!b) throw Error('Unknown building');
      const add = (label, value) => {
        const dt = document.createElement('dt'),
          dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value ?? unavailable;
        facts.append(dt, dd);
      };
      add(t('Address', 'Osoite'), b.address);
      add(
        b.permanentId
          ? t('Permanent building ID', 'Pysyvä rakennustunnus')
          : t('Local map ID', 'Kartan tunniste'),
        id
      );
      add(
        t('Principal use in the register', 'Rekisterin käyttötarkoitus'),
        [b.useCode, b.useLabel].filter(Boolean).join(' · ') || null
      );
      add(t('Recorded apartments', 'Rekisteröidyt asunnot'), b.units != null ? fmt(b.units) : null);
      add(t('Storeys', 'Kerroksia'), b.floors);
      add(t('Gross floor area', 'Kerrosala'), b.floorArea != null ? fmt(b.floorArea) + ' m²' : null);
      add(
        t('Origin', 'Lähtöpiste'),
        b.geometry === 'point'
          ? t('Register point', 'Rekisterin piste')
          : t('Point inside the footprint', 'Rakennuksen sisäpiste')
      );
      if (home) {
        add(
          t('Connection to the walking network', 'Liityntä kävelyverkkoon'),
          home.node >= 0
            ? fmt(Math.round(home.connectorMm / 1000)) + ' m'
            : t('No walking vertex within 250 m', 'Ei kävelyverkon solmua 250 m säteellä')
        );
        if (home.access) {
          add(
            t('First part of the walk', 'Reitin alkuosa'),
            t('Building point to mapped path', 'Rakennuspisteestä kartan polulle') +
              ' · ' +
              fmt(home.access.initialConnectorMm / 1000) +
              ' m'
          );
          add(
            home.access.kind === 'inferred'
              ? t('Estimated resident access via mapped paths', 'Arvioitu kulku tontilta kartoitettuja reittejä pitkin')
              : t('Local access path', 'Tontille johtava kulkureitti'),
            fmt((home.connectorMm - home.access.initialConnectorMm) / 1000) +
              ' m · OSM ' +
              home.access.ways.join(', ')
          );
        }
        add(
          t('Reachable service categories', 'Saavutettavat palvelulajit'),
          home.distances.filter(Number.isFinite).length + ' / ' + home.distances.length
        );
      } else {
        const eligible = housing.residentialUseCodes.includes(b.useCode);
        add(
          t('Residential score', 'Asumisen pisteytys'),
          !eligible
            ? t(
                'Outside the residential principal-use classes',
                'Käyttötarkoitus on asuinrakennusluokkien ulkopuolella'
              )
            : b.units === 0
              ? t('Zero recorded apartments', 'Rekisterissä on nolla asuntoa')
              : t('Apartment count unavailable', 'Asuntomäärä puuttuu')
        );
      }
      note.textContent =
        t('City of Espoo building register', 'Espoon kaupungin rakennusrekisteri') +
        ' · ' +
        housing.sourceTimestamp.slice(0, 10);
    } catch {
      if (id === displayed) {
        note.textContent = t('Building details unavailable. ', 'Rakennuksen tietoja ei voitu hakea. ');
        const retry = document.createElement('button');
        retry.textContent = t('Retry', 'Yritä uudelleen');
        retry.onclick = () => {
          displayed = null;
          show(id, home);
        };
        note.append(retry);
      }
    }
  }
  return { show, load, address: (id) => register?.byId.get(id)?.address };
}
