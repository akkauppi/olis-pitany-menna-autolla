import { t } from './i18n.js';
import { buildingURL } from './espoo.js';
import { walkRequests, serviceRequests } from './walk-source.js';

export function sourceURLs(kind, bbox) {
  if (kind === 'buildings') {
    const [w, s, e, n] = bbox;
    if (w < 25470000 || e > 25500000 || s < 6640000 || n > 6697000 || e - w > 1500 || n - s > 1500)
      throw Error('Building extent outside the Espoo study bounds.');
    return [buildingURL(bbox)];
  }
  if (kind === 'walks') return walkRequests(bbox);
  if (kind === 'services') return serviceRequests(bbox);
  throw Error('Unknown source.');
}

export async function readSource(kind, bbox, parse, { signal, progress = () => {} } = {}) {
  const urls = sourceURLs(kind, bbox),
    errors = [];
  for (let provider = 0; provider < urls.length; provider++) {
    const url = urls[provider];
    const transports = [url];
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      transports.push(
        new URL(
          './api/atlas-source?' + new URLSearchParams({ kind, bbox: bbox.join(','), provider }),
          location.href
        ).href
      );
    }
    for (const [i, path] of transports.entries()) {
      signal?.throwIfAborted();
      progress(
        (i ? t('Local relay → ', 'Paikallinen välityspalvelin → ') : t('Direct → ', 'Suora haku → ')) +
          new URL(url).hostname
      );
      try {
        const timeout = AbortSignal.timeout(kind === 'buildings' ? 30000 : 65000);
        const r = await fetch(path, {
          signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
          credentials: 'omit',
          referrerPolicy: 'strict-origin-when-cross-origin'
        });
        if (!r.ok) {
          const e = Error('HTTP ' + r.status);
          e.upstream = !i;
          throw e;
        }
        const raw = await r.text();
        let value;
        try {
          value = parse(raw);
        } catch (error) {
          error.upstream = true;
          throw error;
        }
        return { value, url, transport: i ? 'local relay' : 'direct', retrieved: new Date().toISOString() };
      } catch (error) {
        signal?.throwIfAborted();
        errors.push(new URL(url).hostname + ' (' + (i ? 'relay' : 'direct') + '): ' + error.message);
        // An actual upstream HTTP/data error will also occur through the same relay.
        if (error.upstream || error.name === 'TimeoutError') break;
      }
    }
  }
  throw Error('Could not load ' + kind + '. ' + errors.join(' · '));
}
