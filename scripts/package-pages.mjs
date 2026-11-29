import { cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { scoringBuild } from './scoring-build.mjs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
const staging = await mkdtemp(path.join(dist, 'pages-'));
try {
  await cp(path.join(root, 'public'), staging, { recursive: true });
  await writeFile(path.join(staging,'walks/scoring-build.json'), JSON.stringify(scoringBuild(staging),null,2)+'\n');
  await cp(path.join(staging, 'index.html'), path.join(staging, 'walks.html'));
  await writeFile(path.join(staging, '.nojekyll'), '');
  const output = path.join(dist, 'pages');
  await rm(output, { recursive: true, force: true });
  await rename(staging, output);
  console.log('Prepared dist/pages.');
} finally {
  await rm(staging, { recursive: true, force: true });
}
