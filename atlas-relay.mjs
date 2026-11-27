import { sourceURLs } from './public/atlas/source-requests.js';

export async function relay(requestURL, res) {
  const query = new URL(requestURL, 'http://localhost').searchParams;
  let url, kind;
  try {
    kind = query.get('kind');
    const bbox = (query.get('bbox') || '').split(',').map(Number);
    const provider = Number(query.get('provider') || 0);
    if (
      bbox.length !== 4 ||
      !bbox.every(Number.isFinite) ||
      bbox[2] <= bbox[0] ||
      bbox[3] <= bbox[1] ||
      !Number.isInteger(provider)
    )
      throw Error();
    url = sourceURLs(kind, bbox)[provider];
    if (!url) throw Error();
  } catch {
    res.writeHead(400);
    res.end('Invalid Espoo source request.');
    return;
  }
  const abort = new AbortController();
  res.once('close', () => abort.abort());
  try {
    const remote = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]),
      headers: { 'User-Agent': 'ResolutionAtlas/1.0 (local Espoo accessibility study)' }
    });
    if (!remote.ok) {
      await remote.body?.cancel();
      throw Error('Upstream HTTP ' + remote.status);
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of remote.body) {
      size += chunk.length;
      if (size > 40 * 1024 * 1024) throw Error('Source exceeds neighbourhood response size.');
      chunks.push(chunk);
    }
    res.writeHead(200, {
      'Content-Type': kind === 'buildings' ? 'application/xml' : 'application/json',
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(Buffer.concat(chunks));
  } catch (e) {
    if (!res.destroyed) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(e.message);
    }
  }
}
