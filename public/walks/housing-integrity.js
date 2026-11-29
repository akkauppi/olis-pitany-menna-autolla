// Housing rows refer to positions in a specific ordered service catalogue.
import { serviceGroups } from '../atlas/service-catalogue.js';

function integrityError(code, message) {
  return Object.assign(new Error(message), { code });
}

export async function checkAssetHash(bytes, expected, label) {
  if (!/^[a-f0-9]{64}$/.test(expected))
    throw integrityError('missing_asset_identity', label + ' has no valid SHA-256 identity.');
  // SubtleCrypto is restricted to secure contexts. LAN previews can use the
  // browser's subresource integrity check on the same bytes without a network request.
  if (!globalThis.crypto?.subtle) {
    if (!('integrity' in Request.prototype))
      throw integrityError('integrity_unavailable', 'Asset verification is unavailable.');
    const integrity =
      'sha256-' + btoa(String.fromCharCode(...expected.match(/../g).map((v) => parseInt(v, 16))));
    const url = URL.createObjectURL(new Blob([bytes]));
    try {
      const response = await fetch(url, { integrity });
      if (!response.ok) throw Error();
    } catch {
      throw integrityError('version_mismatch', label + ' checksum mismatch. Reload matching snapshots.');
    } finally {
      URL.revokeObjectURL(url);
    }
    return;
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (actual !== expected)
    throw integrityError('version_mismatch', label + ' checksum mismatch. Reload matching snapshots.');
}

export function validateHousingCatalogue(homes, metadata, source, categories) {
  if (
    source.graphVersion !== metadata.graphVersion ||
    source.version !== metadata.serviceVersion ||
    source.timestamp !== metadata.serviceTimestamp ||
    source.services.length !== metadata.sourceServiceCount
  ) {
    throw integrityError(
      'version_mismatch',
      'Housing and destination editions differ. Reload matching snapshots.',
    );
  }
  const ids = new Set();
  const groups = source.services.map((site) => {
    if (typeof site.id !== 'string' || !site.id || ids.has(site.id))
      throw integrityError('invalid_destination_id', 'Invalid destination identity.');
    ids.add(site.id);
    return serviceGroups(site);
  });
  for (const h of homes) {
    for (const [i, key] of categories.entries()) {
      const index = h.nearest[i],
        distance = h.distances[i];
      if (distance === null && index === -1) continue;
      if (
        !Number.isSafeInteger(distance) ||
        distance < 0 ||
        !Number.isSafeInteger(index) ||
        !groups[index]?.includes(key) ||
        h.node < 0
      ) {
        throw integrityError('invalid_matrix_join', 'Incompatible route/candidate join at ' + h.id + '/' + key);
      }
    }
  }
}
