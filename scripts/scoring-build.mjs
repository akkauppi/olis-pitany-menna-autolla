// Fingerprint the runtime and static inputs actually served, including local source edits.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function scoringBuild(directory) {
  const files = ['index.html', ...['walks','atlas','vendor'].flatMap(folder => readdirSync(join(directory,folder))
    .filter(name => /\.(js|css)$/.test(name)).map(name => folder+'/'+name)),
    ...['city-homes.bin.gz','espoo-services.json','espoo-walk.bin.gz','districts.json','city-water.json.gz','home-access.json'].map(name=>'atlas/'+name)].sort();
  const sha256 = Object.fromEntries(files.map(f => [f, hash(readFileSync(join(directory,f)))]));
  const git = args => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trimEnd();
  return { edition:'public-runtime-sha256/v1', contentId: hash(JSON.stringify(sha256)),
    baseCommit: git(['rev-parse','HEAD']), dirtyRelevant: git(['status','--porcelain=v1','--untracked-files=all','--',...files.map(f=>'public/'+f)]).split('\n').filter(Boolean),
    sha256 };
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const directory = join(root,'public');
  writeFileSync(join(directory,'walks/scoring-build.json'),JSON.stringify(scoringBuild(directory),null,2)+'\n');
}
