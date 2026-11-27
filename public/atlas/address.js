// Called on form submission. Both address matching and the municipality filter
// run against the Helsinki Metropolitan Area Service Map's public address index.
export async function searchEspooAddress(text, signal) {
  const input = String(text || '').trim();
  const query = input.replace(/(?:,\s*|\s+)(?:\d{5}\s+)?(?:Espoo|Esbo)$/iu, '').trim();
  if (query.length < 2) return [];

  const url = new URL('https://api.hel.fi/servicemap/v2/search/');
  url.search = new URLSearchParams({
    q: query,
    type: 'address',
    municipality: 'espoo',
    page_size: '6',
    format: 'json'
  });
  const timeout = AbortSignal.timeout(15000);
  const options = {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  };
  // The source has separate Finnish and Swedish search indexes.
  const languages = /\bEsbo$/iu.test(input) ? ['sv', 'fi'] : ['fi', 'sv'];
  for (const language of languages) {
    url.searchParams.set('language', language);
    const response = await fetch(url, options);
    if (!response.ok) throw Error('Helsinki Metropolitan Area Service Map returned HTTP ' + response.status);
    const json = await response.json();
    if (!Array.isArray(json.results)) throw Error('The address service returned an unexpected response.');
    const seen = new Set(),
      addresses = [];
    for (const item of json.results) {
      if (
        item.object_type !== 'address' ||
        item.municipality?.id !== 'espoo' ||
        item.location?.type !== 'Point'
      )
        continue;
      const [lon, lat] = item.location.coordinates || [];
      const name = item.name?.[language] || item.name?.fi || item.name?.sv;
      if (typeof name !== 'string' || !Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const label = name + (language === 'sv' ? ', Esbo' : ', Espoo');
      const key = [label, lon, lat].join('|');
      if (!seen.has(key)) {
        addresses.push({ label, lon, lat });
        seen.add(key);
      }
      if (addresses.length === 6) break;
    }
    if (addresses.length) return addresses;
  }
  return [];
}
