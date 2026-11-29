"""Compare the four HSL boarding points in the stratified route audit to independent OSM point records."""
import hashlib
import json
import math
import sys
from pathlib import Path

import osmium
from pyproj import Transformer

root = Path(__file__).resolve().parents[1]
source, output = map(Path, sys.argv[1:])
catalogue = json.loads((root / 'public/atlas/espoo-services.json').read_bytes())
with source.open('rb') as stream:
    if hashlib.file_digest(stream, 'sha256').hexdigest() != catalogue['sourceSha256']:
        raise ValueError('OSM snapshot differs from the audited edition')
sites = {s['id']: s for s in catalogue['services']}
sample = json.loads((root / 'docs/validation/routes/route-sample.json').read_bytes())
bus = [r for r in sample if r['category'] == 'bus']
project = Transformer.from_crs(4326, 3879, always_xy=True).transform
matches = {r['destinationId']: [] for r in bus}
candidates = {k:(sites[k]['ref'], project(sites[k]['lon'],sites[k]['lat'])) for k in matches}
for node in osmium.FileProcessor(str(source), osmium.osm.NODE).with_filter(osmium.filter.KeyFilter('highway', 'public_transport')):
    tags = node.tags
    if tags.get('highway') != 'bus_stop' and tags.get('public_transport') != 'platform':
        continue
    refs = [tags.get(key) for key in ('ref','local_ref','ref:HSL','ref:hsl')]
    for k,(ref,pt) in candidates.items():
        if ref in refs:
            distance = math.dist(pt,project(node.location.lon,node.location.lat))
            matches[k].append({'osmNode':str(node.id), 'osmName':tags.get('name'), 'metresToPublishedPoint':round(distance,2)})
rows = []
for r in bus:
    k = r['destinationId']
    hits = sorted(matches[k],key=lambda h:(h['metresToPublishedPoint'],h['osmNode']))
    rows.append({'stratum':r['reason'],'building':r['building'],'destinationId':k,
                 'publishedRef':sites[k]['ref'], 'publishedName':sites[k]['name'],
                 'sameRefOsmPoints':hits, 'outcome':'matched_reference' if hits else 'no_matching_point_reference'})
output.write_text(json.dumps(rows, ensure_ascii=False, indent=2)+'\n')
